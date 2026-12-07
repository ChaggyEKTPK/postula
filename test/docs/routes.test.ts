import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { openapiDocument } from '../../src/docs/spec.js';

/**
 * Tests de integración de la documentación.
 *
 * No crean usuarios ni datos: solo comprueban que `/docs` y `/openapi.json` se
 * sirven, que son públicos y que la CSP se relaja únicamente en `/docs`.
 */

afterAll(async () => {
  await pool.end();
});

function cspOf(response: request.Response): string {
  return String(response.headers['content-security-policy'] ?? '');
}

describe('GET /docs', () => {
  it('sirve la interfaz Swagger UI sin token', async () => {
    const response = await request(app).get('/docs/');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/text\/html/);
    expect(response.text).toContain('<title>Postula API</title>');
    expect(response.text).toContain('swagger-ui-bundle.js');
  });

  it('redirige /docs a /docs/ para resolver los assets relativos', async () => {
    const response = await request(app).get('/docs');

    expect(response.status).toBe(301);
    expect(response.headers.location).toBe('/docs/');
  });

  it('permite scripts inline solo en su CSP', async () => {
    const response = await request(app).get('/docs/');
    const policy = cspOf(response);

    expect(policy).toMatch(/script-src 'self' 'unsafe-inline'/);
    expect(policy).not.toContain('upgrade-insecure-requests');
  });

  it('sirve los assets estáticos de Swagger UI', async () => {
    const response = await request(app).get('/docs/swagger-ui.css');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/text\/css/);
  });
});

describe('GET /openapi.json', () => {
  it('devuelve la misma especificación que usa la app', async () => {
    const response = await request(app).get('/openapi.json');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body.openapi).toMatch(/^3\.1\.\d+$/);
    expect(response.body.info).toBeDefined();
    expect(response.body.paths).toBeDefined();
    expect(response.body).toEqual(openapiDocument);
  });

  it('es público', async () => {
    const response = await request(app).get('/openapi.json');

    expect(response.status).toBe(200);
  });
});

describe('convivencia con el resto de la API', () => {
  it('/health conserva la CSP estricta', async () => {
    const response = await request(app).get('/health');
    const policy = cspOf(response);
    const scriptSrc = policy
      .split(';')
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith('script-src '));

    expect(scriptSrc).toBe("script-src 'self'");
    expect(scriptSrc).not.toContain('unsafe-inline');
  });

  it('una ruta inexistente sigue respondiendo 404 JSON', async () => {
    const response = await request(app).get('/ruta-inexistente');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Ruta no encontrada' });
  });
});
