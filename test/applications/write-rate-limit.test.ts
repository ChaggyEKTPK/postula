import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createWriteLimiter } from '../../src/middleware/rate-limit.js';

/**
 * El límite de escrituras se prueba con una app mínima y un tope de 2: así no
 * hay que generar 200 peticiones ni depender de la base de datos.
 */

function buildApp(limit: number) {
  const app = express();
  const limiter = createWriteLimiter(limit);

  // Simula lo que hace `requireAuth`: deja el usuario que será la clave.
  app.use((req, _res, next) => {
    req.user = { id: 'usuario-1' };
    next();
  });

  app.get('/recurso', limiter, (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/recurso', limiter, (_req, res) => {
    res.status(201).json({ ok: true });
  });

  return app;
}

describe('limitWrites', () => {
  it('limita las escrituras por usuario y responde 429', async () => {
    const app = buildApp(2);

    expect((await request(app).post('/recurso')).status).toBe(201);
    expect((await request(app).post('/recurso')).status).toBe(201);

    const bloqueada = await request(app).post('/recurso');

    expect(bloqueada.status).toBe(429);
    expect(bloqueada.body.error).toBe(
      'Demasiadas escrituras. Intenta de nuevo más tarde.',
    );
  });

  it('no cuenta las lecturas ni las bloquea', async () => {
    const app = buildApp(1);

    expect((await request(app).post('/recurso')).status).toBe(201);
    expect((await request(app).post('/recurso')).status).toBe(429);

    // La lectura sigue disponible después de agotar las escrituras.
    expect((await request(app).get('/recurso')).status).toBe(200);
  });
});
