import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { auth, crearPostulacion, crearUsuario } from '../helpers.js';

/**
 * Tests de documentos de la postulación asistida.
 *
 * La plantilla se rellena desde la postulación guardada (y la descripción
 * de la vacante si la postulación nació de una importación); el contenido
 * enviado a mano manda sobre la plantilla.
 */

const sufijo = Date.now();
const emailA = `test-documents-a-${sufijo}@example.com`;
const emailB = `test-documents-b-${sufijo}@example.com`;
const emailDemo = `test-documents-demo-${sufijo}@demo.postula.local`;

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
    'test-documents-%',
  ]);
  await pool.end();
});

describe('POST /applications/:id/documents', () => {
  it('genera el CV desde los datos de la postulación', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'cv' });

    expect(response.status).toBe(201);
    expect(response.body.document.tipo).toBe('cv');
    expect(response.body.document.titulo).toBe('CV — Backend');
    expect(response.body.document.contenido).toContain('Test SA');
    expect(response.body.document.contenido).toContain('Backend');
    expect(response.body.document.contenido).toContain('[Completa:');
  });

  it('el contenido enviado a mano manda sobre la plantilla', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'otro', titulo: 'Notas', contenido: 'Texto propio' });

    expect(response.status).toBe(201);
    expect(response.body.document.titulo).toBe('Notas');
    expect(response.body.document.contenido).toBe('Texto propio');
  });

  it('la carta cita la descripción de la vacante de origen', async () => {
    const postulacion = await crearPostulacion(tokenA);

    const user = await pool.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [emailA],
    );
    const posting = await pool.query<{ id: string }>(
      `INSERT INTO job_postings (user_id, url, title, description, origin)
       VALUES ($1, 'https://93.184.216.1/carta', 'Backend', 'SentinelZzq única de la vacante', 'open-graph')
       RETURNING id`,
      [user.rows[0]!.id],
    );

    await pool.query(
      'UPDATE applications SET job_posting_id = $1 WHERE id = $2',
      [posting.rows[0]!.id, postulacion],
    );

    const response = await request(app)
      .post(`/applications/${postulacion}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'carta' });

    expect(response.status).toBe(201);
    expect(response.body.document.contenido).toContain(
      'Estimado equipo de Test SA:',
    );
    expect(response.body.document.contenido).toContain('SentinelZzq');
  });

  it('responde 400 con un tipo inválido', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'pdf' });

    expect(response.status).toBe(400);
  });

  it('responde 403 al superar el tope de documentos demo', async () => {
    const postulacion = await crearPostulacion(tokenDemo);

    await pool.query(
      `INSERT INTO application_documents (application_id, tipo, titulo)
       SELECT $1, 'otro', 'Demo ' || g FROM generate_series(1, 5) AS g`,
      [postulacion],
    );

    const response = await request(app)
      .post(`/applications/${postulacion}/documents`)
      .set(auth(tokenDemo))
      .send({ tipo: 'otro' });

    expect(response.status).toBe(403);
    expect(response.body.error).toContain('cuenta demo');
  });
});

describe('GET /applications/:id/documents', () => {
  it('pagina los documentos con limit y cursor', async () => {
    for (const titulo of ['Extra 1', 'Extra 2']) {
      const creado = await request(app)
        .post(`/applications/${applicationId}/documents`)
        .set(auth(tokenA))
        .send({ tipo: 'otro', titulo, contenido: 'x' });

      expect(creado.status).toBe(201);
    }

    const primera = await request(app)
      .get(`/applications/${applicationId}/documents?limit=2`)
      .set(auth(tokenA));

    expect(primera.status).toBe(200);
    expect(primera.body.documents).toHaveLength(2);
    expect(primera.body.nextCursor).toEqual(expect.any(String));

    const segunda = await request(app)
      .get(
        `/applications/${applicationId}/documents?limit=2&cursor=${encodeURIComponent(primera.body.nextCursor)}`,
      )
      .set(auth(tokenA));

    expect(segunda.body.documents.length).toBeGreaterThan(0);
    expect(segunda.status).toBe(200);
  });
});

describe('PATCH y DELETE /applications/:id/documents/:documentId', () => {
  it('edita título y contenido, y no acepta cambiar el tipo', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'carta', contenido: 'Borrador' });

    const id = creado.body.document.id as string;

    const editado = await request(app)
      .patch(`/applications/${applicationId}/documents/${id}`)
      .set(auth(tokenA))
      .send({ titulo: 'Carta final', contenido: 'Versión editada' });

    expect(editado.status).toBe(200);
    expect(editado.body.document.titulo).toBe('Carta final');
    expect(editado.body.document.contenido).toBe('Versión editada');
    expect(editado.body.document.tipo).toBe('carta');

    const conTipo = await request(app)
      .patch(`/applications/${applicationId}/documents/${id}`)
      .set(auth(tokenA))
      .send({ tipo: 'cv' });

    expect(conTipo.status).toBe(400);

    const vacio = await request(app)
      .patch(`/applications/${applicationId}/documents/${id}`)
      .set(auth(tokenA))
      .send({});

    expect(vacio.status).toBe(400);
  });

  it('borra el documento y responde 404 al repetir', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'otro', titulo: 'Borrar' });

    const id = creado.body.document.id as string;

    const borrado = await request(app)
      .delete(`/applications/${applicationId}/documents/${id}`)
      .set(auth(tokenA));

    expect(borrado.status).toBe(204);

    const repeticion = await request(app)
      .delete(`/applications/${applicationId}/documents/${id}`)
      .set(auth(tokenA));

    expect(repeticion.status).toBe(404);
  });
});

describe('ownership y cascada', () => {
  it('un documento ajeno responde 404 en todas las rutas', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'otro', titulo: 'Privado' });

    const id = creado.body.document.id as string;

    const lista = await request(app)
      .get(`/applications/${applicationId}/documents`)
      .set(auth(tokenB));
    expect(lista.status).toBe(404);

    const alta = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenB))
      .send({ tipo: 'cv' });
    expect(alta.status).toBe(404);

    const edicion = await request(app)
      .patch(`/applications/${applicationId}/documents/${id}`)
      .set(auth(tokenB))
      .send({ titulo: 'X' });
    expect(edicion.status).toBe(404);

    const borrado = await request(app)
      .delete(`/applications/${applicationId}/documents/${id}`)
      .set(auth(tokenB));
    expect(borrado.status).toBe(404);
  });

  it('al borrar la postulación sus documentos dejan de existir', async () => {
    const postulacion = await crearPostulacion(tokenA);

    await request(app)
      .post(`/applications/${postulacion}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'cv' });

    await request(app)
      .delete(`/applications/${postulacion}`)
      .set(auth(tokenA));

    const lista = await request(app)
      .get(`/applications/${postulacion}/documents`)
      .set(auth(tokenA));

    expect(lista.status).toBe(404);
  });
});

describe('versiones de documento', () => {
  it('cada edición guarda la anterior y restaurar la intercambia', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'otro', titulo: 'Doc', contenido: 'v1' });

    const id = creado.body.document.id as string;

    await request(app)
      .patch(`/applications/${applicationId}/documents/${id}`)
      .set(auth(tokenA))
      .send({ contenido: 'v2' });

    await request(app)
      .patch(`/applications/${applicationId}/documents/${id}`)
      .set(auth(tokenA))
      .send({ titulo: 'Doc 2' });

    const historial = await request(app)
      .get(`/applications/${applicationId}/documents/${id}/versions`)
      .set(auth(tokenA));

    expect(historial.status).toBe(200);
    expect(historial.body.versions).toHaveLength(2);
    // Más reciente primero: el estado (Doc, v2) antes de titularse Doc 2.
    expect(historial.body.versions[0].titulo).toBe('Doc');
    expect(historial.body.versions[0].contenido).toBe('v2');
    expect(historial.body.versions[1].contenido).toBe('v1');

    const primeraVersion = historial.body.versions[1].id as string;

    const restaurado = await request(app)
      .post(
        `/applications/${applicationId}/documents/${id}/versions/${primeraVersion}/restore`,
      )
      .set(auth(tokenA));

    expect(restaurado.status).toBe(200);
    expect(restaurado.body.document.titulo).toBe('Doc');
    expect(restaurado.body.document.contenido).toBe('v1');

    // Restaurar dejó snapshot del estado reemplazado: 3 versiones.
    const trasRestaurar = await request(app)
      .get(`/applications/${applicationId}/documents/${id}/versions`)
      .set(auth(tokenA));

    expect(trasRestaurar.body.versions).toHaveLength(3);

    // Restaurar lo mismo otra vez no crea snapshot nueva (sin cambio).
    const repetido = await request(app)
      .post(
        `/applications/${applicationId}/documents/${id}/versions/${primeraVersion}/restore`,
      )
      .set(auth(tokenA));

    expect(repetido.status).toBe(200);

    const final = await request(app)
      .get(`/applications/${applicationId}/documents/${id}/versions`)
      .set(auth(tokenA));

    expect(final.body.versions).toHaveLength(3);
  });

  it('versiones ajenas responden 404 y versión inexistente también', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'otro', titulo: 'Privado', contenido: 'v1' });

    const id = creado.body.document.id as string;

    await request(app)
      .patch(`/applications/${applicationId}/documents/${id}`)
      .set(auth(tokenA))
      .send({ contenido: 'v2' });

    const ajena = await request(app)
      .get(`/applications/${applicationId}/documents/${id}/versions`)
      .set(auth(tokenB));

    expect(ajena.status).toBe(404);

    const restauracion = await request(app)
      .post(
        `/applications/${applicationId}/documents/${id}/versions/00000000-0000-4000-8000-000000000000/restore`,
      )
      .set(auth(tokenA));

    expect(restauracion.status).toBe(404);
    expect(restauracion.body.error).toContain('Versión no encontrada');
  });
});

describe('con perfil profesional creado (Fase 4)', () => {
  it('el CV generado usa las secciones del perfil en vez de marcadores', async () => {
    const perfil = await request(app)
      .put('/me/profile')
      .set(auth(tokenA))
      .send({
        titulo: 'Backend Developer (perfil)',
        experiencia: 'ExperienciaPerfilZzq en APIs de pagos.',
        habilidades: 'NodeZzq, PostgreSQL',
      });

    expect(perfil.status).toBe(200);

    const response = await request(app)
      .post(`/applications/${applicationId}/documents`)
      .set(auth(tokenA))
      .send({ tipo: 'cv' });

    expect(response.status).toBe(201);
    expect(response.body.document.contenido).toContain(
      'Backend Developer (perfil)',
    );
    expect(response.body.document.contenido).toContain(
      'ExperienciaPerfilZzq en APIs de pagos.',
    );
    expect(response.body.document.contenido).not.toContain(
      '[Completa: empresas anteriores',
    );
  });
});
