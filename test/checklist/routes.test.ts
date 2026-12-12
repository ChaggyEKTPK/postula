import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { auth, crearPostulacion, crearUsuario } from '../helpers.js';

/**
 * Tests del checklist de la postulación asistida: orden, marca de pasos,
 * ownership en dos niveles, tope demo y cascada.
 */

const sufijo = Date.now();
const emailA = `test-checklist-a-${sufijo}@example.com`;
const emailB = `test-checklist-b-${sufijo}@example.com`;
const emailDemo = `test-checklist-demo-${sufijo}@demo.postula.local`;

let tokenA = '';
let tokenB = '';
let tokenDemo = '';
let applicationId = '';

beforeAll(async () => {
  tokenA = await crearUsuario(emailA);
  tokenB = await crearUsuario(emailB);
  tokenDemo = await crearUsuario(emailDemo);
  applicationId = await crearPostulacion(tokenA);
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [
    'test-checklist-%',
  ]);
  await pool.end();
});

describe('POST /applications/:id/checklist', () => {
  it('crea pasos con orden automático al final', async () => {
    const primero = await request(app)
      .post(`/applications/${applicationId}/checklist`)
      .set(auth(tokenA))
      .send({ texto: 'Enviar CV' });

    expect(primero.status).toBe(201);
    expect(primero.body.item.orden).toBe(0);
    expect(primero.body.item.completado).toBe(false);

    const segundo = await request(app)
      .post(`/applications/${applicationId}/checklist`)
      .set(auth(tokenA))
      .send({ texto: 'Dar seguimiento' });

    expect(segundo.body.item.orden).toBe(1);
  });

  it('respeta un orden explícito al listar', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/checklist`)
      .set(auth(tokenA))
      .send({ texto: 'Preparar entrevista', orden: 10 });

    expect(creado.status).toBe(201);

    const lista = await request(app)
      .get(`/applications/${applicationId}/checklist`)
      .set(auth(tokenA));

    const textos = lista.body.checklistItems.map(
      (item: { texto: string }) => item.texto,
    );

    expect(textos.at(-1)).toBe('Preparar entrevista');
  });

  it('responde 400 con texto vacío o tipos incorrectos', async () => {
    const vacio = await request(app)
      .post(`/applications/${applicationId}/checklist`)
      .set(auth(tokenA))
      .send({ texto: '   ' });

    expect(vacio.status).toBe(400);

    const marcado = await request(app)
      .post(`/applications/${applicationId}/checklist`)
      .set(auth(tokenA))
      .send({ texto: 'X', completado: 'si' });

    expect(marcado.status).toBe(400);
  });

  it('responde 403 al superar el tope de pasos demo', async () => {
    const postulacion = await crearPostulacion(tokenDemo);

    await pool.query(
      `INSERT INTO application_checklist_items (application_id, texto, orden)
       SELECT $1, 'Paso ' || g, g FROM generate_series(0, 19) AS g`,
      [postulacion],
    );

    const response = await request(app)
      .post(`/applications/${postulacion}/checklist`)
      .set(auth(tokenDemo))
      .send({ texto: 'Uno más' });

    expect(response.status).toBe(403);
    expect(response.body.error).toContain('cuenta demo');
  });
});

describe('PATCH y DELETE /applications/:id/checklist/:itemId', () => {
  it('marca el paso como completado y lo edita', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/checklist`)
      .set(auth(tokenA))
      .send({ texto: 'Enviar portafolio' });

    const id = creado.body.item.id as string;

    const editado = await request(app)
      .patch(`/applications/${applicationId}/checklist/${id}`)
      .set(auth(tokenA))
      .send({ completado: true, texto: 'Enviar portafolio (PDF)' });

    expect(editado.status).toBe(200);
    expect(editado.body.item.completado).toBe(true);
    expect(editado.body.item.texto).toBe('Enviar portafolio (PDF)');

    const vacio = await request(app)
      .patch(`/applications/${applicationId}/checklist/${id}`)
      .set(auth(tokenA))
      .send({});

    expect(vacio.status).toBe(400);
  });

  it('borra el paso y responde 404 al repetir', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/checklist`)
      .set(auth(tokenA))
      .send({ texto: 'Borrar' });

    const id = creado.body.item.id as string;

    const borrado = await request(app)
      .delete(`/applications/${applicationId}/checklist/${id}`)
      .set(auth(tokenA));

    expect(borrado.status).toBe(204);

    const repeticion = await request(app)
      .delete(`/applications/${applicationId}/checklist/${id}`)
      .set(auth(tokenA));

    expect(repeticion.status).toBe(404);
  });
});

describe('ownership y cascada', () => {
  it('un paso ajeno responde 404 en todas las rutas', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/checklist`)
      .set(auth(tokenA))
      .send({ texto: 'Privado' });

    const id = creado.body.item.id as string;

    const lista = await request(app)
      .get(`/applications/${applicationId}/checklist`)
      .set(auth(tokenB));
    expect(lista.status).toBe(404);

    const alta = await request(app)
      .post(`/applications/${applicationId}/checklist`)
      .set(auth(tokenB))
      .send({ texto: 'X' });
    expect(alta.status).toBe(404);

    const edicion = await request(app)
      .patch(`/applications/${applicationId}/checklist/${id}`)
      .set(auth(tokenB))
      .send({ completado: true });
    expect(edicion.status).toBe(404);

    const borrado = await request(app)
      .delete(`/applications/${applicationId}/checklist/${id}`)
      .set(auth(tokenB));
    expect(borrado.status).toBe(404);
  });

  it('al borrar la postulación su checklist deja de existir', async () => {
    const postulacion = await crearPostulacion(tokenA);

    await request(app)
      .post(`/applications/${postulacion}/checklist`)
      .set(auth(tokenA))
      .send({ texto: 'Cascada' });

    await request(app)
      .delete(`/applications/${postulacion}`)
      .set(auth(tokenA));

    const lista = await request(app)
      .get(`/applications/${postulacion}/checklist`)
      .set(auth(tokenA));

    expect(lista.status).toBe(404);
  });
});
