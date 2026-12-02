import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';

/**
 * Tests de integración de entrevistas.
 *
 * Igual que contactos: dos usuarios (`test-sub-*`) para verificar que una
 * postulación o entrevista ajena responde 404.
 */

const PREFIJO = 'test-interviews-';
const sufijo = Date.now();
const emailA = `${PREFIJO}ia-${sufijo}@example.com`;
const emailB = `${PREFIJO}ib-${sufijo}@example.com`;
const password = 'Password123!';

let tokenA = '';
let tokenB = '';
let applicationId = '';

function auth(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

async function crearUsuario(email: string): Promise<string> {
  await request(app)
    .post('/auth/register')
    .send({ email, password, nombre: 'Test' });

  const login = await request(app)
    .post('/auth/login')
    .send({ email, password });

  return login.body.token as string;
}

async function crearPostulacion(token: string): Promise<string> {
  const response = await request(app)
    .post('/applications')
    .set(auth(token))
    .send({ empresa: 'Entrevistas SA', puesto: 'Backend' });

  return response.body.application.id as string;
}

beforeAll(async () => {
  tokenA = await crearUsuario(emailA);
  tokenB = await crearUsuario(emailB);
  applicationId = await crearPostulacion(tokenA);
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${PREFIJO}%`]);
  await pool.end();
});

describe('POST /applications/:id/interviews', () => {
  it('crea la entrevista con resultado pendiente por defecto', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({
        etapa: 'Técnica',
        fecha: '2026-12-10T15:00:00-06:00',
        modalidad: 'videollamada',
        entrevistador: 'Ana',
      });

    expect(response.status).toBe(201);
    expect(response.body.interview.etapa).toBe('Técnica');
    expect(response.body.interview.resultado).toBe('pendiente');
    expect(response.body.interview.fecha).toBe('2026-12-10T21:00:00.000Z');
  });

  it('acepta resultado explícito y fecha en UTC', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({
        etapa: 'Cultural',
        fecha: '2026-12-01T10:00:00Z',
        resultado: 'paso',
      });

    expect(response.status).toBe(201);
    expect(response.body.interview.resultado).toBe('paso');
  });

  it('rechaza una fecha sin zona horaria', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({ etapa: 'RRHH', fecha: '2026-12-10T15:00:00' });

    expect(response.status).toBe(400);
  });

  it('rechaza una fecha sin hora', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({ etapa: 'RRHH', fecha: '2026-12-10' });

    expect(response.status).toBe(400);
  });

  it('rechaza una modalidad inválida', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({
        etapa: 'RRHH',
        fecha: '2026-12-10T15:00:00Z',
        modalidad: 'holograma',
      });

    expect(response.status).toBe(400);
  });

  it('rechaza un resultado inválido', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({
        etapa: 'RRHH',
        fecha: '2026-12-10T15:00:00Z',
        resultado: 'quizas',
      });

    expect(response.status).toBe(400);
  });

  it('rechaza campos desconocidos', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({
        etapa: 'RRHH',
        fecha: '2026-12-10T15:00:00Z',
        application_id: applicationId,
      });

    expect(response.status).toBe(400);
  });

  it('responde 404 si la postulación es de otro usuario', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenB))
      .send({ etapa: 'Ajena', fecha: '2026-12-10T15:00:00Z' });

    expect(response.status).toBe(404);
  });
});

describe('GET /applications/:id/interviews', () => {
  it('lista por fecha ascendente: las próximas primero', async () => {
    const response = await request(app)
      .get(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA));

    expect(response.status).toBe(200);
    expect(
      response.body.interviews.map((i: { etapa: string }) => i.etapa),
    ).toEqual(['Cultural', 'Técnica']);
  });

  it('responde 404 para la postulación de otro usuario', async () => {
    const response = await request(app)
      .get(`/applications/${applicationId}/interviews`)
      .set(auth(tokenB));

    expect(response.status).toBe(404);
  });

  it('responde 400 con un id que no es UUID', async () => {
    const response = await request(app)
      .get('/applications/123/interviews')
      .set(auth(tokenA));

    expect(response.status).toBe(400);
  });
});

describe('PATCH /applications/:id/interviews/:interviewId', () => {
  it('actualiza el resultado y refresca updated_at', async () => {
    const creada = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({ etapa: 'Final', fecha: '2026-12-20T15:00:00Z' });

    const id = creada.body.interview.id as string;

    const response = await request(app)
      .patch(`/applications/${applicationId}/interviews/${id}`)
      .set(auth(tokenA))
      .send({ resultado: 'no_paso', notas: 'Feedback pendiente' });

    expect(response.status).toBe(200);
    expect(response.body.interview.resultado).toBe('no_paso');
    expect(response.body.interview.notas).toBe('Feedback pendiente');
    expect(
      new Date(response.body.interview.updated_at).getTime(),
    ).toBeGreaterThanOrEqual(
      new Date(creada.body.interview.updated_at).getTime(),
    );
  });

  it('responde 400 si el cuerpo está vacío', async () => {
    const creada = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({ etapa: 'Vacía', fecha: '2026-12-21T15:00:00Z' });

    const response = await request(app)
      .patch(
        `/applications/${applicationId}/interviews/${creada.body.interview.id}`,
      )
      .set(auth(tokenA))
      .send({});

    expect(response.status).toBe(400);
  });

  it('responde 404 si la entrevista es de una postulación ajena', async () => {
    const creada = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({ etapa: 'Protegida', fecha: '2026-12-22T15:00:00Z' });

    const response = await request(app)
      .patch(
        `/applications/${applicationId}/interviews/${creada.body.interview.id}`,
      )
      .set(auth(tokenB))
      .send({ resultado: 'paso' });

    expect(response.status).toBe(404);
  });
});

describe('DELETE /applications/:id/interviews/:interviewId', () => {
  it('borra la entrevista y responde 404 al repetir', async () => {
    const creada = await request(app)
      .post(`/applications/${applicationId}/interviews`)
      .set(auth(tokenA))
      .send({ etapa: 'Borrar', fecha: '2026-12-23T15:00:00Z' });

    const id = creada.body.interview.id as string;

    const borrado = await request(app)
      .delete(`/applications/${applicationId}/interviews/${id}`)
      .set(auth(tokenA));

    expect(borrado.status).toBe(204);

    const segunda = await request(app)
      .delete(`/applications/${applicationId}/interviews/${id}`)
      .set(auth(tokenA));

    expect(segunda.status).toBe(404);
  });
});

describe('cascada', () => {
  it('al borrar la postulación sus entrevistas dejan de existir', async () => {
    const postulacion = await crearPostulacion(tokenA);

    await request(app)
      .post(`/applications/${postulacion}/interviews`)
      .set(auth(tokenA))
      .send({ etapa: 'Cascada', fecha: '2026-12-24T15:00:00Z' });

    const borrado = await request(app)
      .delete(`/applications/${postulacion}`)
      .set(auth(tokenA));

    expect(borrado.status).toBe(204);

    const response = await request(app)
      .get(`/applications/${postulacion}/interviews`)
      .set(auth(tokenA));

    expect(response.status).toBe(404);
  });
});
