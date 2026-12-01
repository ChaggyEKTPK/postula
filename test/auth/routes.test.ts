import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';

/**
 * Tests de integración de las rutas de auth.
 *
 * Usan la base configurada en DATABASE_URL (PostgreSQL local o el servicio de
 * CI). Todos los correos empiezan por `test-auth-` para poder limpiarlos sin
 * tocar datos reales.
 */

const PREFIJO = 'test-auth-';
const email = `${PREFIJO}${Date.now()}@example.com`;
const password = 'Password123!';

let token = '';

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${PREFIJO}%`]);
  await pool.end();
});

describe('POST /auth/register', () => {
  it('crea el usuario y no expone el hash', async () => {
    const response = await request(app)
      .post('/auth/register')
      .send({ email, password, nombre: 'Test' });

    expect(response.status).toBe(201);
    expect(response.body.user.email).toBe(email);
    expect(response.body.user).not.toHaveProperty('password_hash');
  });

  it('responde 409 si el correo ya existe, sin distinguir mayúsculas', async () => {
    const response = await request(app)
      .post('/auth/register')
      .send({ email: email.toUpperCase(), password, nombre: 'Test' });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe('El correo ya está registrado');
  });

  it('responde 400 con datos inválidos', async () => {
    const response = await request(app)
      .post('/auth/register')
      .send({ email: 'no-es-correo', password: 'corta', nombre: '' });

    expect(response.status).toBe(400);
    expect(response.body.details).toBeDefined();
  });
});

describe('POST /auth/login', () => {
  it('devuelve token y usuario con credenciales correctas', async () => {
    const response = await request(app)
      .post('/auth/login')
      .send({ email, password });

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe(email);
    expect(typeof response.body.token).toBe('string');
    expect(response.body.user).not.toHaveProperty('password_hash');

    token = response.body.token;
  });

  it('responde 401 con contraseña incorrecta', async () => {
    const response = await request(app)
      .post('/auth/login')
      .send({ email, password: 'Incorrecta123!' });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Credenciales inválidas');
  });

  it('responde el mismo 401 si el correo no existe', async () => {
    const response = await request(app)
      .post('/auth/login')
      .send({ email: `${PREFIJO}nadie@example.com`, password });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Credenciales inválidas');
  });
});

describe('GET /me', () => {
  it('devuelve el perfil con un token válido', async () => {
    const response = await request(app)
      .get('/me')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.user.email).toBe(email);
  });

  it('responde 401 sin token', async () => {
    const response = await request(app).get('/me');

    expect(response.status).toBe(401);
  });
});
