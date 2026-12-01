import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { signToken } from '../../src/lib/jwt.js';
import { requireAuth } from '../../src/middleware/auth.js';
import { errorHandler } from '../../src/middleware/error.js';

/**
 * App mínima para probar el middleware sin depender de la app completa ni de
 * la base de datos.
 */
const app = express();

app.get('/protegida', requireAuth, (req, res) => {
  res.json({ userId: req.user?.id });
});

app.use(errorHandler);

describe('requireAuth', () => {
  it('deja pasar un token válido y expone el usuario', async () => {
    const token = signToken('usuario-de-prueba');

    const response = await request(app)
      .get('/protegida')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId: 'usuario-de-prueba' });
  });

  it('responde 401 sin cabecera Authorization', async () => {
    const response = await request(app).get('/protegida');

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Token no proporcionado');
  });

  it('responde 401 con un esquema distinto de Bearer', async () => {
    const response = await request(app)
      .get('/protegida')
      .set('Authorization', 'Basic abc123');

    expect(response.status).toBe(401);
  });

  it('responde 401 con un token inválido', async () => {
    const response = await request(app)
      .get('/protegida')
      .set('Authorization', 'Bearer no-es-un-jwt');

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Token inválido o expirado');
  });
});
