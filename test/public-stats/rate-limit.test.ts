import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';

/**
 * Test del límite de `/public/stats`.
 *
 * El límite es de 60 peticiones por minuto e IP. Se envían 61 de forma
 * secuencial: las primeras 60 deben pasar y la última debe recibir 429.
 *
 * Este archivo se ejecuta aislado, así que el contador en memoria no afecta a
 * otros tests que consulten el mismo endpoint.
 */

afterAll(async () => {
  await pool.end();
});

describe('rate limit de /public/stats', () => {
  it('bloquea la petición 61 con un error JSON', async () => {
    for (let i = 0; i < 60; i += 1) {
      const response = await request(app).get('/public/stats');
      expect(response.status).toBe(200);
    }

    const blocked = await request(app).get('/public/stats');

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: 'Demasiadas solicitudes. Intenta de nuevo más tarde.',
    });
  });
});
