import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';

/**
 * Errores que genera `express.json()` antes de llegar a las rutas.
 *
 * El manejador central los traduce a JSON legible sin filtrar detalles
 * internos ni el mensaje original del parser.
 */

afterAll(async () => {
  await pool.end();
});

describe('errores del parser JSON', () => {
  it('responde 413 si el cuerpo supera 100 KB', async () => {
    const response = await request(app)
      .post('/auth/login')
      .send({ email: 'persona@example.com', password: 'x'.repeat(150_000) });

    expect(response.status).toBe(413);
    expect(response.body).toEqual({ error: 'Solicitud inválida' });
  });

  it('responde 415 si el charset no es UTF', async () => {
    const response = await request(app)
      .post('/auth/login')
      .set('Content-Type', 'application/json; charset=iso-8859-1')
      .send('{"email":"persona@example.com","password":"Password123!"}');

    expect(response.status).toBe(415);
    expect(response.body).toEqual({ error: 'Solicitud inválida' });
  });
});
