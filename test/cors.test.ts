import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';

/**
 * Tests de CORS.
 *
 * En `NODE_ENV=test` el origen permitido por defecto es el de Astro. Un origen
 * desconocido no recibe cabeceras: el navegador bloquea la lectura sin que el
 * servidor tenga que responder un 403.
 */

const ALLOWED_ORIGIN = 'http://localhost:4321';
const DENIED_ORIGIN = 'https://evil.example';

afterAll(async () => {
  await pool.end();
});

describe('CORS', () => {
  it('permite el origen de Astro y refleja el origen', async () => {
    const response = await request(app)
      .get('/health')
      .set('Origin', ALLOWED_ORIGIN);

    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe(
      ALLOWED_ORIGIN,
    );
    expect(response.headers.vary).toContain('Origin');
  });

  it('no agrega cabeceras para un origen desconocido', async () => {
    const response = await request(app)
      .get('/health')
      .set('Origin', DENIED_ORIGIN);

    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('responde el preflight con métodos, cabeceras y caché', async () => {
    const response = await request(app)
      .options('/applications/11111111-1111-4111-8111-111111111111')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Access-Control-Request-Method', 'PATCH')
      .set(
        'Access-Control-Request-Headers',
        'Authorization,Content-Type,Idempotency-Key',
      );

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(
      ALLOWED_ORIGIN,
    );
    expect(response.headers['access-control-allow-methods']).toContain('PATCH');
    expect(response.headers['access-control-allow-headers']).toContain(
      'Authorization',
    );
    // El cliente envía Idempotency-Key al crear postulaciones: sin este
    // header permitido el navegador bloquea la petición real.
    expect(response.headers['access-control-allow-headers']).toContain(
      'Idempotency-Key',
    );
    expect(response.headers['access-control-expose-headers']).toContain(
      'X-Request-Id',
    );
    expect(response.headers['access-control-max-age']).toBe('86400');
  });

  it('no responde preflight a un origen desconocido', async () => {
    const response = await request(app)
      .options('/applications/11111111-1111-4111-8111-111111111111')
      .set('Origin', DENIED_ORIGIN)
      .set('Access-Control-Request-Method', 'PATCH');

    // `cors` no corta el preflight cuando el origen no está permitido: la
    // petición sigue su curso y muere en `requireAuth`. El navegador la
    // bloquea igual porque no llega ninguna cabecera CORS.
    expect(response.status).toBe(401);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('permite peticiones sin Origin (curl y health checks)', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });
});
