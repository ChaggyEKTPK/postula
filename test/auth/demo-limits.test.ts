import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { limitDemoWrites } from '../../src/middleware/rate-limit.js';
import { auth, crearUsuario, TEST_PASSWORD } from '../helpers.js';

/**
 * Restricciones de las cuentas demo (@demo.postula.local), vía HTTP.
 *
 * Una sola cuenta demo recorre los topes en orden: postulaciones (20),
 * contactos por postulación (10), entrevistas por postulación (10),
 * bloqueo de DELETE /me y el limitador de escrituras reducido (50/15 min,
 * probado aparte con una app mínima para no gastar la ventana real).
 */

const sufijo = Date.now();
const emailDemo = `test-demo-limits-${sufijo}@demo.postula.local`;

let tokenDemo = '';
let primeraPostulacion = '';

beforeAll(async () => {
  tokenDemo = await crearUsuario(emailDemo);
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE lower(email) = lower($1)', [
    emailDemo,
  ]);
  await pool.end();
});

describe('topes de filas de la cuenta demo', () => {
  it('permite 20 postulaciones y rechaza la 21ª con 403', async () => {
    for (let i = 1; i <= 20; i++) {
      const response = await request(app)
        .post('/applications')
        .set(auth(tokenDemo))
        .send({ empresa: `Demo ${i}`, puesto: 'QA' });

      expect(response.status).toBe(201);
      if (i === 1) {
        primeraPostulacion = response.body.application.id as string;
      }
    }

    const excedida = await request(app)
      .post('/applications')
      .set(auth(tokenDemo))
      .send({ empresa: 'Demo 21', puesto: 'QA' });

    expect(excedida.status).toBe(403);
    expect(excedida.body.error).toContain('máximo de 20 postulaciones');
  });

  it('permite 10 contactos en una postulación y rechaza el 11º', async () => {
    for (let i = 1; i <= 10; i++) {
      const response = await request(app)
        .post(`/applications/${primeraPostulacion}/contacts`)
        .set(auth(tokenDemo))
        .send({ nombre: `Contacto ${i}` });

      expect(response.status).toBe(201);
    }

    const excedido = await request(app)
      .post(`/applications/${primeraPostulacion}/contacts`)
      .set(auth(tokenDemo))
      .send({ nombre: 'Contacto 11' });

    expect(excedido.status).toBe(403);
    expect(excedido.body.error).toContain('máximo de 10 contactos');
  });

  it('permite 10 entrevistas en una postulación y rechaza la 11ª', async () => {
    for (let i = 1; i <= 10; i++) {
      const response = await request(app)
        .post(`/applications/${primeraPostulacion}/interviews`)
        .set(auth(tokenDemo))
        .send({ etapa: `Etapa ${i}`, fecha: '2027-01-15T15:00:00Z' });

      expect(response.status).toBe(201);
    }

    const excedida = await request(app)
      .post(`/applications/${primeraPostulacion}/interviews`)
      .set(auth(tokenDemo))
      .send({ etapa: 'Etapa 11', fecha: '2027-01-15T15:00:00Z' });

    expect(excedida.status).toBe(403);
    expect(excedida.body.error).toContain('máximo de 10 entrevistas');
  });
});

describe('DELETE /me en cuentas demo', () => {
  it('responde 403 y la cuenta sigue existiendo', async () => {
    // Se envía la contraseña correcta: el 403 debe salir por la regla demo,
    // no por la re-autenticación que DELETE /me ahora exige a todos.
    const response = await request(app)
      .delete('/me')
      .set(auth(tokenDemo))
      .send({ password: TEST_PASSWORD });

    expect(response.status).toBe(403);

    const me = await request(app).get('/me').set(auth(tokenDemo));

    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(emailDemo);
  });
});

describe('limitDemoWrites', () => {
  it('aplica 50 escrituras por ventana solo a cuentas demo', async () => {
    const mini = express();

    mini.use((req, _res, next) => {
      req.user =
        req.header('x-cuenta') === 'demo'
          ? { id: 'demo-unit', email: 'demo@demo.postula.local' }
          : { id: 'normal-unit', email: 'normal@example.com' };
      next();
    });
    mini.post('/recurso', limitDemoWrites, (_req, res) => {
      res.status(201).json({ ok: true });
    });

    // La cuenta demo se agota a las 50 escrituras.
    for (let i = 0; i < 50; i++) {
      const ok = await request(mini).post('/recurso').set('x-cuenta', 'demo');

      expect(ok.status).toBe(201);
    }

    const bloqueada = await request(mini)
      .post('/recurso')
      .set('x-cuenta', 'demo');

    expect(bloqueada.status).toBe(429);

    // Una cuenta normal no consume la ventana demo.
    const normal = await request(mini)
      .post('/recurso')
      .set('x-cuenta', 'normal');

    expect(normal.status).toBe(201);
  });
});
