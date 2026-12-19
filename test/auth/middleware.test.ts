import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../../src/db/pool.js';
import { signToken } from '../../src/lib/jwt.js';
import { requireAuth } from '../../src/middleware/auth.js';
import { errorHandler } from '../../src/middleware/error.js';

/**
 * App mínima para probar el middleware. Desde P0 `requireAuth` consulta la
 * tabla `users`, así que se crea un usuario real y se limpia al terminar.
 */
const app = express();

app.get('/protegida', requireAuth, (req, res) => {
  res.json({ userId: req.user?.id });
});

app.use(errorHandler);

/** Hash bcrypt válido; no se usa para iniciar sesión, solo para el NOT NULL. */
const PASSWORD_HASH =
  '$2b$12$IU5uaToSB7GkFXiKXyV26uA.UCQQV4PJzlTQx5hkER7ckaONvIA1i';
const email = `test-auth-mw-${Date.now()}@example.com`;
let userId = '';

beforeAll(async () => {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, nombre)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [email, PASSWORD_HASH, 'Test'],
  );

  userId = result.rows[0]!.id;
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  await pool.end();
});

describe('requireAuth', () => {
  it('deja pasar un token válido y expone el usuario', async () => {
    // Versión 0: la del usuario recién creado (DEFAULT de la migración 010).
    const token = signToken(userId, 0);

    const response = await request(app)
      .get('/protegida')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId });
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

  it('responde 401 si el `sub` no es un UUID', async () => {
    // `signToken` es interno y no valida; la frontera es `verifyToken`.
    const token = signToken('usuario-de-prueba', 0);

    const response = await request(app)
      .get('/protegida')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Token inválido o expirado');
  });

  it('responde 401 si el usuario del token ya no existe', async () => {
    const token = signToken(randomUUID(), 0);

    const response = await request(app)
      .get('/protegida')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Sesión inválida');
  });
});
