import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';

/**
 * Test del límite de `/auth`.
 *
 * El límite es de 20 intentos por IP cada 15 minutos y se aplica a todo el
 * router, antes de validar el cuerpo: un intento inválido también cuenta.
 *
 * Se usan cuerpos inválidos a propósito para no tocar la base de datos. El
 * archivo se ejecuta aislado, así que el contador en memoria no afecta a los
 * tests de `auth/routes.test.ts`.
 */

afterAll(async () => {
  await pool.end();
});

describe('rate limit de /auth', () => {
  it('bloquea el intento 21 con un error JSON', async () => {
    const invalidBody = { email: 'no-es-un-correo' };

    for (let i = 0; i < 20; i += 1) {
      const response = await request(app)
        .post('/auth/register')
        .send(invalidBody);

      expect(response.status).toBe(400);
    }

    const blocked = await request(app).post('/auth/register').send(invalidBody);

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: 'Demasiados intentos. Intenta de nuevo más tarde.',
    });
  });
});
