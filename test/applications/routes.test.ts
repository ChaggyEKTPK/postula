import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { auth, crearUsuario } from '../helpers.js';

/**
 * Tests de integración del CRUD de postulaciones.
 *
 * Crean dos usuarios (`test-apps-*`) para comprobar el aislamiento por dueño.
 * El `ON DELETE CASCADE` limpia postulaciones, eventos, contactos y entrevistas.
 */

const PREFIJO = 'test-apps-';
const sufijo = Date.now();
const emailA = `${PREFIJO}a-${sufijo}@example.com`;
const emailB = `${PREFIJO}b-${sufijo}@example.com`;

let tokenA = '';
let tokenB = '';

beforeAll(async () => {
  tokenA = await crearUsuario(emailA);
  tokenB = await crearUsuario(emailB);
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${PREFIJO}%`]);
  await pool.end();
});

describe('POST /applications', () => {
  it('crea la postulación con estado guardada y su evento inicial', async () => {
    const response = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Acme', puesto: 'Backend' });

    expect(response.status).toBe(201);
    expect(response.body.application.estado).toBe('guardada');
    expect(response.body.application.moneda).toBe('MXN');
    expect(response.body.application.aplicado_en).toBeNull();

    const detalle = await request(app)
      .get(`/applications/${response.body.application.id}`)
      .set(auth(tokenA));

    expect(detalle.status).toBe(200);
    expect(detalle.body.events).toHaveLength(1);
    expect(detalle.body.events[0].estado_anterior).toBeNull();
    expect(detalle.body.events[0].estado_nuevo).toBe('guardada');
  });

  it('acepta estado inicial aplicado y rellena aplicado_en', async () => {
    const response = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({
        empresa: 'Globex',
        puesto: 'Frontend',
        estado: 'aplicado',
      });

    expect(response.status).toBe(201);
    expect(response.body.application.estado).toBe('aplicado');
    expect(response.body.application.aplicado_en).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
  });

  it('rechaza salario_min mayor que salario_max', async () => {
    const response = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({
        empresa: 'Initech',
        puesto: 'QA',
        salario_min: 50_000,
        salario_max: 40_000,
      });

    expect(response.status).toBe(400);
  });

  it('rechaza campos desconocidos', async () => {
    const response = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Acme', puesto: 'Backend', user_id: 'otro' });

    expect(response.status).toBe(400);
  });
});

describe('GET /applications', () => {
  it('solo devuelve las postulaciones del usuario autenticado', async () => {
    const response = await request(app)
      .get('/applications')
      .set(auth(tokenB));

    expect(response.status).toBe(200);
    expect(response.body.applications).toHaveLength(0);
    expect(response.body.nextCursor).toBeNull();
  });

  it('filtra por estado y por empresa', async () => {
    const aplicadas = await request(app)
      .get('/applications?estado=aplicado')
      .set(auth(tokenA));

    expect(aplicadas.status).toBe(200);
    expect(
      aplicadas.body.applications.every(
        (item: { estado: string }) => item.estado === 'aplicado',
      ),
    ).toBe(true);

    const porEmpresa = await request(app)
      .get('/applications?empresa=globex')
      .set(auth(tokenA));

    expect(porEmpresa.body.applications).toHaveLength(1);
    expect(porEmpresa.body.applications[0].empresa).toBe('Globex');
  });

  it('pagina con keyset sin repetir ni saltar filas', async () => {
    for (const nombre of ['Uno', 'Dos', 'Tres']) {
      await request(app)
        .post('/applications')
        .set(auth(tokenA))
        .send({ empresa: `Pagina ${nombre}`, puesto: 'Test' });
    }

    const primera = await request(app)
      .get('/applications?limit=2')
      .set(auth(tokenA));

    expect(primera.status).toBe(200);
    expect(primera.body.applications).toHaveLength(2);
    expect(primera.body.nextCursor).toBeTruthy();

    const segunda = await request(app)
      .get(
        `/applications?limit=2&cursor=${encodeURIComponent(primera.body.nextCursor)}`,
      )
      .set(auth(tokenA));

    expect(segunda.status).toBe(200);

    const idsPrimera = primera.body.applications.map(
      (item: { id: string }) => item.id,
    );
    const idsSegunda = segunda.body.applications.map(
      (item: { id: string }) => item.id,
    );

    expect(idsPrimera.filter((id: string) => idsSegunda.includes(id))).toEqual(
      [],
    );
  });

  it('responde 400 con un cursor inválido', async () => {
    const response = await request(app)
      .get('/applications?cursor=no-es-un-cursor')
      .set(auth(tokenA));

    expect(response.status).toBe(400);
  });
});

describe('GET /applications/:id', () => {
  it('responde 404 para una postulación de otro usuario', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Umbrella', puesto: 'SRE' });

    const response = await request(app)
      .get(`/applications/${creada.body.application.id}`)
      .set(auth(tokenB));

    expect(response.status).toBe(404);
  });

  it('responde 400 con un id que no es UUID', async () => {
    const response = await request(app)
      .get('/applications/123')
      .set(auth(tokenA));

    expect(response.status).toBe(400);
  });
});

describe('PATCH /applications/:id', () => {
  it('actualiza campos y no permite cambiar el estado', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Hooli', puesto: 'Data' });

    const id = creada.body.application.id as string;

    const conEstado = await request(app)
      .patch(`/applications/${id}`)
      .set(auth(tokenA))
      .send({ estado: 'oferta' });

    expect(conEstado.status).toBe(400);

    const actualizada = await request(app)
      .patch(`/applications/${id}`)
      .set(auth(tokenA))
      .send({ empresa: 'Hooli Renombrada', notas: 'Primera llamada' });

    expect(actualizada.status).toBe(200);
    expect(actualizada.body.application.empresa).toBe('Hooli Renombrada');
    expect(actualizada.body.application.notas).toBe('Primera llamada');
    expect(actualizada.body.application.estado).toBe('guardada');
  });

  it('limpia la URL con null explícito en PATCH', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({
        empresa: 'Con URL',
        puesto: 'Test',
        url: 'https://jobs.example.com/puesto',
      });

    expect(creada.status).toBe(201);

    const limpiada = await request(app)
      .patch(`/applications/${creada.body.application.id}`)
      .set(auth(tokenA))
      .send({ url: null });

    expect(limpiada.status).toBe(200);
    expect(limpiada.body.application.url).toBeNull();
  });

  it('responde 400 si un PATCH parcial rompe el rango de salario', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({
        empresa: 'Rango',
        puesto: 'Test',
        salario_min: 1000,
        salario_max: 2000,
      });

    const response = await request(app)
      .patch(`/applications/${creada.body.application.id}`)
      .set(auth(tokenA))
      .send({ salario_max: 500 });

    expect(response.status).toBe(400);
  });
});

describe('PATCH /applications/:id/estado', () => {
  it('cambia el estado y registra el evento en la misma operación', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Estado', puesto: 'Test' });

    const id = creada.body.application.id as string;

    const cambio = await request(app)
      .patch(`/applications/${id}/estado`)
      .set(auth(tokenA))
      .send({ estado: 'entrevista', nota: 'Llamada agendada' });

    expect(cambio.status).toBe(200);
    expect(cambio.body.application.estado).toBe('entrevista');
    expect(cambio.body.event.estado_anterior).toBe('guardada');
    expect(cambio.body.event.estado_nuevo).toBe('entrevista');
    expect(cambio.body.event.nota).toBe('Llamada agendada');

    const detalle = await request(app)
      .get(`/applications/${id}`)
      .set(auth(tokenA));

    expect(detalle.body.events).toHaveLength(2);
  });

  it('es idempotente con el mismo estado: no crea evento', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Idempotente', puesto: 'Test' });

    const id = creada.body.application.id as string;

    const cambio = await request(app)
      .patch(`/applications/${id}/estado`)
      .set(auth(tokenA))
      .send({ estado: 'guardada' });

    expect(cambio.status).toBe(200);
    expect(cambio.body.event).toBeNull();

    const detalle = await request(app)
      .get(`/applications/${id}`)
      .set(auth(tokenA));

    expect(detalle.body.events).toHaveLength(1);
  });

  it('responde 404 si la postulación es de otro usuario', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Ajena', puesto: 'Test' });

    const response = await request(app)
      .patch(`/applications/${creada.body.application.id}/estado`)
      .set(auth(tokenB))
      .send({ estado: 'oferta' });

    expect(response.status).toBe(404);
  });
});

describe('GET /applications/:id/events', () => {
  it('pagina el historial y comprueba el ownership', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Historial', puesto: 'Test' });

    const id = creada.body.application.id as string;

    for (const estado of ['aplicado', 'entrevista']) {
      const cambio = await request(app)
        .patch(`/applications/${id}/estado`)
        .set(auth(tokenA))
        .send({ estado });

      expect(cambio.status).toBe(200);
    }

    const primera = await request(app)
      .get(`/applications/${id}/events?limit=2`)
      .set(auth(tokenA));

    expect(primera.status).toBe(200);
    expect(primera.body.events).toHaveLength(2);
    expect(primera.body.nextCursor).toEqual(expect.any(String));

    const segunda = await request(app)
      .get(
        `/applications/${id}/events?limit=2&cursor=${encodeURIComponent(primera.body.nextCursor)}`,
      )
      .set(auth(tokenA));

    expect(segunda.status).toBe(200);
    expect(segunda.body.events).toHaveLength(1);
    expect(segunda.body.nextCursor).toBeNull();

    const estados = [
      ...primera.body.events,
      ...segunda.body.events,
    ].map((evento: { estado_nuevo: string }) => evento.estado_nuevo);

    expect(estados.sort()).toEqual(['aplicado', 'entrevista', 'guardada']);

    const ajena = await request(app)
      .get(`/applications/${id}/events`)
      .set(auth(tokenB));

    expect(ajena.status).toBe(404);
  });

  it('responde 400 con un cursor inválido', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Cursor', puesto: 'Test' });

    const response = await request(app)
      .get(
        `/applications/${creada.body.application.id}/events?cursor=x`,
      )
      .set(auth(tokenA));

    expect(response.status).toBe(400);
  });
});

describe('POST /applications con Idempotency-Key', () => {
  it('un reintento con la misma llave devuelve la misma postulación (200)', async () => {
    const body = { empresa: 'Idempotente', puesto: 'Backend' };

    const primera = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .set('Idempotency-Key', 'test-key-uno')
      .send(body);

    expect(primera.status).toBe(201);

    const segunda = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .set('Idempotency-Key', 'test-key-uno')
      .send(body);

    expect(segunda.status).toBe(200);
    expect(segunda.body.application.id).toBe(primera.body.application.id);

    const lista = await request(app)
      .get('/applications?q=Idempotente')
      .set(auth(tokenA));

    // Otra prueba del archivo también crea una empresa «Idempotente»;
    // lo que garantiza la llave es que ESTA postulación aparezca una vez.
    expect(
      lista.body.applications.filter(
        (application: { id: string }) =>
          application.id === primera.body.application.id,
      ),
    ).toHaveLength(1);
  });

  it('la misma llave con otro cuerpo responde 409', async () => {
    const response = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .set('Idempotency-Key', 'test-key-uno')
      .send({ empresa: 'Idempotente', puesto: 'Frontend' });

    expect(response.status).toBe(409);
  });

  it('una llave distinta crea otra postulación y una inválida da 400', async () => {
    const body = { empresa: 'Idempotente', puesto: 'Backend' };

    const otra = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .set('Idempotency-Key', 'test-key-dos')
      .send(body);

    expect(otra.status).toBe(201);

    const invalida = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .set('Idempotency-Key', 'con espacios!')
      .send(body);

    expect(invalida.status).toBe(400);
  });
});

describe('GET /applications/export.csv', () => {
  it('exporta las postulaciones propias con escape CSV correcto', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({
        empresa: 'CsvTest',
        puesto: 'Backend',
        notas: 'Con "comillas", y coma\nsalto de línea',
      });

    expect(creada.status).toBe(201);

    const response = await request(app)
      .get('/applications/export.csv')
      .set(auth(tokenA));

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.headers['content-disposition']).toContain(
      'postula-export.csv',
    );
    expect(response.text).toContain('id,empresa,puesto,url,modalidad');
    expect(response.text).toContain('CsvTest');
    expect(response.text).toContain('"Con ""comillas"", y coma');
    expect(response.text).toContain('salto de línea"');

    const ajena = await request(app)
      .get('/applications/export.csv')
      .set(auth(tokenB));

    expect(ajena.text).not.toContain('CsvTest');

    const sinToken = await request(app).get('/applications/export.csv');

    expect(sinToken.status).toBe(401);
  });
});

describe('DELETE /applications/:id', () => {
  it('borra la postulación y deja de aparecer', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Borrar', puesto: 'Test' });

    const id = creada.body.application.id as string;

    const borrado = await request(app)
      .delete(`/applications/${id}`)
      .set(auth(tokenA));

    expect(borrado.status).toBe(204);

    const detalle = await request(app)
      .get(`/applications/${id}`)
      .set(auth(tokenA));

    expect(detalle.status).toBe(404);
  });

  it('responde 404 al borrar dos veces', async () => {
    const creada = await request(app)
      .post('/applications')
      .set(auth(tokenA))
      .send({ empresa: 'Doble', puesto: 'Test' });

    const id = creada.body.application.id as string;

    await request(app).delete(`/applications/${id}`).set(auth(tokenA));
    const segunda = await request(app)
      .delete(`/applications/${id}`)
      .set(auth(tokenA));

    expect(segunda.status).toBe(404);
  });
});
