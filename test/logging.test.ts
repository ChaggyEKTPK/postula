import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';

/**
 * Tests del id de correlación.
 *
 * Toda respuesta debe traer `X-Request-Id`, incluso las rutas ignoradas por el
 * log automático como `/health`.
 */

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterAll(async () => {
  await pool.end();
});

describe('X-Request-Id', () => {
  it('genera un UUID cuando el cliente no envía uno', async () => {
    const response = await request(app).get('/health');

    expect(response.headers['x-request-id']).toMatch(UUID_V4);
  });

  it('reutiliza el id válido del cliente', async () => {
    const response = await request(app)
      .get('/health')
      .set('X-Request-Id', 'cliente-abc.123');

    expect(response.headers['x-request-id']).toBe('cliente-abc.123');
  });

  it('reemplaza un id con formato inválido', async () => {
    const response = await request(app)
      .get('/health')
      .set('X-Request-Id', 'valor con espacios');

    expect(response.headers['x-request-id']).not.toBe('valor con espacios');
    expect(response.headers['x-request-id']).toMatch(UUID_V4);
  });
});
