import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { getPublicCounter } from '../../src/modules/stats/service.js';

/**
 * Tests del contador público de la home del portafolio (GET /public/counter).
 *
 * Contrato: sin autenticación, sin datos personales; solo el número total
 * de postulaciones, o el total de la cuenta fijada en el servidor mediante
 * COUNTER_USER_EMAIL (el correo nunca aparece en la respuesta).
 */
describe('GET /public/counter', () => {
  it('responde 200 sin auth y solo con la clave postulaciones', async () => {
    const res = await request(app).get('/public/counter');

    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['postulaciones']);
    expect(typeof res.body.postulaciones).toBe('number');
    expect(res.body.postulaciones).toBeGreaterThanOrEqual(0);
  });

  it('incluye la cabecera de caché pública de 60 segundos', async () => {
    const res = await request(app).get('/public/counter');

    expect(res.headers['cache-control']).toContain('max-age=60');
  });

  it('cuenta 0 para un correo que no tiene cuenta', async () => {
    const counter = await getPublicCounter('nadie-sin-cuenta@example.com');

    expect(counter).toEqual({ postulaciones: 0 });
  });

  it('sin correo devuelve el total general (>= el de cualquier cuenta)', async () => {
    const total = await getPublicCounter(null);
    const deUnaCuenta = await getPublicCounter('nadie-sin-cuenta@example.com');

    expect(total.postulaciones).toBeGreaterThanOrEqual(deUnaCuenta.postulaciones);
  });
});
