import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { auth, crearUsuario } from '../helpers.js';

/**
 * Tests del perfil profesional (`/me/profile`).
 *
 * Sin perfil la lectura devuelve `{ profile: null }` (estado normal, no
 * error); el PUT crea o reemplaza completo (los omitidos quedan en null).
 */

const sufijo = Date.now();
const emailA = `test-profile-a-${sufijo}@example.com`;
const emailB = `test-profile-b-${sufijo}@example.com`;

let tokenA = '';
let tokenB = '';

beforeAll(async () => {
  tokenA = await crearUsuario(emailA);
  tokenB = await crearUsuario(emailB);
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [
    'test-profile-%',
  ]);
  await pool.end();
});

describe('/me/profile', () => {
  it('sin perfil devuelve null y exige autenticación', async () => {
    const sinToken = await request(app).get('/me/profile');

    expect(sinToken.status).toBe(401);

    const response = await request(app)
      .get('/me/profile')
      .set(auth(tokenA));

    expect(response.status).toBe(200);
    expect(response.body.profile).toBeNull();
  });

  it('el PUT crea el perfil y la lectura lo devuelve', async () => {
    const creado = await request(app)
      .put('/me/profile')
      .set(auth(tokenA))
      .send({
        titulo: 'Backend Developer',
        resumen: 'APIs con Node y PostgreSQL.',
        experiencia: 'Tres años en servicios financieros.',
        habilidades: 'Node.js, TypeScript, PostgreSQL',
        formacion: 'Ingeniería en Sistemas',
        ubicacion: 'CDMX',
        telefono: '+52 55 0000 0000',
        enlace_portafolio: 'https://portafolio.example.com',
      });

    expect(creado.status).toBe(200);
    expect(creado.body.profile.titulo).toBe('Backend Developer');
    expect(creado.body.profile.experiencia).toContain('servicios financieros');

    const lectura = await request(app)
      .get('/me/profile')
      .set(auth(tokenA));

    expect(lectura.body.profile.titulo).toBe('Backend Developer');
    expect(lectura.body.profile.enlace_portafolio).toBe(
      'https://portafolio.example.com',
    );
  });

  it('otro PUT reemplaza completo: lo omitido queda en null', async () => {
    const reemplazado = await request(app)
      .put('/me/profile')
      .set(auth(tokenA))
      .send({ titulo: 'Backend Senior' });

    expect(reemplazado.status).toBe(200);
    expect(reemplazado.body.profile.titulo).toBe('Backend Senior');
    expect(reemplazado.body.profile.resumen).toBeNull();
    expect(reemplazado.body.profile.experiencia).toBeNull();
  });

  it('el perfil de otro usuario no se ve ni se pisa', async () => {
    const ajeno = await request(app)
      .get('/me/profile')
      .set(auth(tokenB));

    expect(ajeno.body.profile).toBeNull();
  });

  it('responde 400 con enlace no http o cuerpo vacío', async () => {
    const enlaceMalo = await request(app)
      .put('/me/profile')
      .set(auth(tokenA))
      .send({ enlace_portafolio: 'ftp://example.com/cv' });

    expect(enlaceMalo.status).toBe(400);

    const vacio = await request(app)
      .put('/me/profile')
      .set(auth(tokenA))
      .send({});

    expect(vacio.status).toBe(400);
  });
});
