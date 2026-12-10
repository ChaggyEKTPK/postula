import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { auth, crearPostulacion, crearUsuario } from '../helpers.js';

/**
 * Tests de integración de contactos.
 *
 * Crean dos usuarios (`test-sub-*`) para comprobar el ownership en dos niveles:
 * postulación ajena y contacto de otra postulación. El `ON DELETE CASCADE`
 * limpia contactos y entrevistas al borrar el usuario.
 */

const PREFIJO = 'test-contacts-';
const sufijo = Date.now();
const emailA = `${PREFIJO}a-${sufijo}@example.com`;
const emailB = `${PREFIJO}b-${sufijo}@example.com`;

let tokenA = '';
let tokenB = '';
let applicationId = '';

beforeAll(async () => {
  tokenA = await crearUsuario(emailA);
  tokenB = await crearUsuario(emailB);
  applicationId = await crearPostulacion(tokenA);
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${PREFIJO}%`]);
  await pool.end();
});

describe('POST /applications/:id/contacts', () => {
  it('crea el contacto asociado a la postulación', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA))
      .send({
        nombre: 'Ana Pérez',
        rol: 'Reclutadora',
        email: 'ana@example.com',
        linkedin: 'https://linkedin.com/in/ana',
        notas: 'Primer contacto',
      });

    expect(response.status).toBe(201);
    expect(response.body.contact.nombre).toBe('Ana Pérez');
    expect(response.body.contact.application_id).toBe(applicationId);
    expect(response.body.contact.email).toBe('ana@example.com');
    expect(response.body.contact.updated_at).toBeTruthy();
  });

  it('acepta campos opcionales vacíos y los guarda como null', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA))
      .send({ nombre: 'Luis Soto', rol: '', email: '', notas: null });

    expect(response.status).toBe(201);
    expect(response.body.contact.rol).toBeNull();
    expect(response.body.contact.email).toBeNull();
    expect(response.body.contact.notas).toBeNull();
  });

  it('rechaza un email inválido', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA))
      .send({ nombre: 'Mal Email', email: 'no-es-email' });

    expect(response.status).toBe(400);
  });

  it('rechaza un linkedin que no sea http/https', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA))
      .send({ nombre: 'Ftp', linkedin: 'ftp://example.com/perfil' });

    expect(response.status).toBe(400);
  });

  it('rechaza campos desconocidos', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA))
      .send({ nombre: 'Intruso', application_id: applicationId });

    expect(response.status).toBe(400);
  });

  it('responde 404 si la postulación es de otro usuario', async () => {
    const response = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenB))
      .send({ nombre: 'Ajeno' });

    expect(response.status).toBe(404);
  });
});

describe('GET /applications/:id/contacts', () => {
  it('lista los contactos del más antiguo al más nuevo', async () => {
    const response = await request(app)
      .get(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA));

    expect(response.status).toBe(200);
    expect(response.body.contacts.map((c: { nombre: string }) => c.nombre)).toEqual(
      ['Ana Pérez', 'Luis Soto'],
    );
  });

  it('responde 404 para la postulación de otro usuario', async () => {
    const response = await request(app)
      .get(`/applications/${applicationId}/contacts`)
      .set(auth(tokenB));

    expect(response.status).toBe(404);
  });

  it('responde 400 con un id que no es UUID', async () => {
    const response = await request(app)
      .get('/applications/123/contacts')
      .set(auth(tokenA));

    expect(response.status).toBe(400);
  });
});

describe('PATCH /applications/:id/contacts/:contactId', () => {
  it('actualiza campos, permite limpiarlos y refresca updated_at', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA))
      .send({ nombre: 'Editar', rol: 'CTO', notas: 'Vieja nota' });

    const id = creado.body.contact.id as string;

    const response = await request(app)
      .patch(`/applications/${applicationId}/contacts/${id}`)
      .set(auth(tokenA))
      .send({ rol: 'VP Engineering', notas: null });

    expect(response.status).toBe(200);
    expect(response.body.contact.rol).toBe('VP Engineering');
    expect(response.body.contact.notas).toBeNull();
    expect(response.body.contact.nombre).toBe('Editar');
    expect(
      new Date(response.body.contact.updated_at).getTime(),
    ).toBeGreaterThanOrEqual(new Date(creado.body.contact.updated_at).getTime());
  });

  it('responde 400 si el cuerpo está vacío', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA))
      .send({ nombre: 'Vacío' });

    const response = await request(app)
      .patch(
        `/applications/${applicationId}/contacts/${creado.body.contact.id}`,
      )
      .set(auth(tokenA))
      .send({});

    expect(response.status).toBe(400);
  });

  it('responde 404 si el contacto es de una postulación ajena', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA))
      .send({ nombre: 'Protegido' });

    const response = await request(app)
      .patch(
        `/applications/${applicationId}/contacts/${creado.body.contact.id}`,
      )
      .set(auth(tokenB))
      .send({ rol: 'Hack' });

    expect(response.status).toBe(404);
  });

  it('responde 404 si el contacto no pertenece a esa postulación', async () => {
    const otra = await crearPostulacion(tokenA);

    const creado = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA))
      .send({ nombre: 'Otra app' });

    const response = await request(app)
      .patch(`/applications/${otra}/contacts/${creado.body.contact.id}`)
      .set(auth(tokenA))
      .send({ rol: 'Cambio' });

    expect(response.status).toBe(404);
  });

  it('responde 400 con un contactId que no es UUID', async () => {
    const response = await request(app)
      .patch(`/applications/${applicationId}/contacts/123`)
      .set(auth(tokenA))
      .send({ rol: 'X' });

    expect(response.status).toBe(400);
  });
});

describe('DELETE /applications/:id/contacts/:contactId', () => {
  it('borra el contacto y responde 404 al repetir', async () => {
    const creado = await request(app)
      .post(`/applications/${applicationId}/contacts`)
      .set(auth(tokenA))
      .send({ nombre: 'Borrar' });

    const id = creado.body.contact.id as string;

    const borrado = await request(app)
      .delete(`/applications/${applicationId}/contacts/${id}`)
      .set(auth(tokenA));

    expect(borrado.status).toBe(204);

    const segunda = await request(app)
      .delete(`/applications/${applicationId}/contacts/${id}`)
      .set(auth(tokenA));

    expect(segunda.status).toBe(404);
  });
});

describe('paginación', () => {
  it('pagina los contactos con limit y cursor sin repetirlos', async () => {
    const postulacion = await crearPostulacion(tokenA);

    for (const nombre of ['Uno', 'Dos', 'Tres']) {
      const creado = await request(app)
        .post(`/applications/${postulacion}/contacts`)
        .set(auth(tokenA))
        .send({ nombre });

      expect(creado.status).toBe(201);
    }

    const primera = await request(app)
      .get(`/applications/${postulacion}/contacts?limit=2`)
      .set(auth(tokenA));

    expect(primera.status).toBe(200);
    expect(primera.body.contacts).toHaveLength(2);
    expect(primera.body.nextCursor).toEqual(expect.any(String));

    const segunda = await request(app)
      .get(
        `/applications/${postulacion}/contacts?limit=2&cursor=${encodeURIComponent(primera.body.nextCursor)}`,
      )
      .set(auth(tokenA));

    expect(segunda.status).toBe(200);
    expect(segunda.body.contacts).toHaveLength(1);
    expect(segunda.body.nextCursor).toBeNull();

    const nombres = [
      ...primera.body.contacts,
      ...segunda.body.contacts,
    ].map((contacto: { nombre: string }) => contacto.nombre);

    expect(nombres.sort()).toEqual(['Dos', 'Tres', 'Uno']);
  });

  it('responde 400 con un cursor inválido', async () => {
    const response = await request(app)
      .get(`/applications/${applicationId}/contacts?cursor=no-es-un-cursor`)
      .set(auth(tokenA));

    expect(response.status).toBe(400);
  });

  it('responde 400 si limit supera el máximo', async () => {
    const response = await request(app)
      .get(`/applications/${applicationId}/contacts?limit=201`)
      .set(auth(tokenA));

    expect(response.status).toBe(400);
  });
});

describe('cascada', () => {
  it('al borrar la postulación sus contactos dejan de existir', async () => {
    const postulacion = await crearPostulacion(tokenA);

    await request(app)
      .post(`/applications/${postulacion}/contacts`)
      .set(auth(tokenA))
      .send({ nombre: 'Cascada' });

    const borrado = await request(app)
      .delete(`/applications/${postulacion}`)
      .set(auth(tokenA));

    expect(borrado.status).toBe(204);

    const response = await request(app)
      .get(`/applications/${postulacion}/contacts`)
      .set(auth(tokenA));

    expect(response.status).toBe(404);
  });
});
