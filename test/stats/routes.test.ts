import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { auth, crearPostulacion, crearUsuario } from '../helpers.js';
import { getPublicStats } from '../../src/modules/stats/service.js';

/**
 * Tests de integración de estadísticas.
 *
 * El usuario A tiene un conjunto fijo de postulaciones, entrevistas y
 * contactos para comprobar conteos, tasas y serie mensual. El usuario B se usa
 * para el caso vacío, el aislamiento y el tiempo medio hasta aplicar.
 */

const PREFIJO = 'test-stats-';
const sufijo = Date.now();
const emailA = `${PREFIJO}a-${sufijo}@example.com`;
const emailB = `${PREFIJO}b-${sufijo}@example.com`;

let tokenA = '';
let tokenB = '';

async function cambiarEstado(
  token: string,
  id: string,
  estado: string,
): Promise<void> {
  await request(app)
    .patch(`/applications/${id}/estado`)
    .set(auth(token))
    .send({ estado });
}

async function crearEntrevista(
  token: string,
  applicationId: string,
  body: Record<string, unknown>,
): Promise<void> {
  await request(app)
    .post(`/applications/${applicationId}/interviews`)
    .set(auth(token))
    .send(body);
}

beforeAll(async () => {
  tokenA = await crearUsuario(emailA);
  tokenB = await crearUsuario(emailB);

  // 1: guardada, remoto.
  const uno = await crearPostulacion(tokenA, {
    empresa: 'Uno',
    puesto: 'Backend',
    modalidad: 'remoto',
  });

  // 2: aplicada, híbrida.
  await crearPostulacion(tokenA, {
    empresa: 'Dos',
    puesto: 'Backend',
    modalidad: 'hibrido',
    estado: 'aplicado',
  });

  // 3: aplicada -> entrevista, presencial.
  const tres = await crearPostulacion(tokenA, {
    empresa: 'Tres',
    puesto: 'Backend',
    modalidad: 'presencial',
    estado: 'aplicado',
  });
  await cambiarEstado(tokenA, tres, 'entrevista');

  // 4: aplicada -> entrevista -> oferta.
  const cuatro = await crearPostulacion(tokenA, {
    empresa: 'Cuatro',
    puesto: 'Backend',
    estado: 'aplicado',
  });
  await cambiarEstado(tokenA, cuatro, 'entrevista');
  await cambiarEstado(tokenA, cuatro, 'oferta');

  // 5: aplicada -> rechazo.
  const cinco = await crearPostulacion(tokenA, {
    empresa: 'Cinco',
    puesto: 'Backend',
    estado: 'aplicado',
  });
  await cambiarEstado(tokenA, cinco, 'rechazo');

  // 6: guardada -> descartada (nunca se aplicó).
  const seis = await crearPostulacion(tokenA, {
    empresa: 'Seis',
    puesto: 'Backend',
  });
  await cambiarEstado(tokenA, seis, 'descartada');

  // Dos contactos en la primera postulación.
  await request(app)
    .post(`/applications/${uno}/contacts`)
    .set(auth(tokenA))
    .send({ nombre: 'Contacto Uno' });
  await request(app)
    .post(`/applications/${uno}/contacts`)
    .set(auth(tokenA))
    .send({ nombre: 'Contacto Dos' });

  // Tres entrevistas: una futura pendiente y dos pasadas con resultado.
  await crearEntrevista(tokenA, tres, {
    etapa: 'Técnica',
    fecha: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  });
  await crearEntrevista(tokenA, tres, {
    etapa: 'RRHH',
    fecha: new Date(Date.now() - 7 * 86_400_000).toISOString(),
    resultado: 'paso',
  });
  await crearEntrevista(tokenA, tres, {
    etapa: 'Cultural',
    fecha: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    resultado: 'no_paso',
  });
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${PREFIJO}%`]);
  await pool.end();
});

describe('GET /stats', () => {
  it('responde 401 sin token', async () => {
    const response = await request(app).get('/stats');
    expect(response.status).toBe(401);
  });

  it('devuelve ceros para un usuario sin datos', async () => {
    const response = await request(app).get('/stats').set(auth(tokenB));

    expect(response.status).toBe(200);
    expect(response.body.resumen.total).toBe(0);
    expect(response.body.conversion.aplicadas).toBe(0);
    expect(response.body.conversion.tasa_respuesta).toBe(0);
    expect(response.body.conversion.tasa_entrevista).toBe(0);
    expect(response.body.conversion.tasa_oferta).toBe(0);
    expect(response.body.entrevistas.total).toBe(0);
    expect(response.body.contactos.total).toBe(0);
    expect(response.body.tiempos.dias_hasta_aplicar).toBe(0);
    expect(response.body.por_mes).toHaveLength(6);
    expect(
      response.body.por_mes.every(
        (m: { postulaciones: number }) => m.postulaciones === 0,
      ),
    ).toBe(true);
  });

  it('cuenta postulaciones por estado y modalidad', async () => {
    const response = await request(app).get('/stats').set(auth(tokenA));

    expect(response.status).toBe(200);
    expect(response.body.resumen.total).toBe(6);
    expect(response.body.resumen.por_estado).toEqual({
      guardada: 1,
      aplicado: 1,
      entrevista: 1,
      prueba: 0,
      oferta: 1,
      rechazo: 1,
      descartada: 1,
    });
    expect(response.body.resumen.por_modalidad).toEqual({
      remoto: 1,
      hibrido: 1,
      presencial: 1,
      sin_especificar: 3,
    });
  });

  it('calcula conversiones sobre las postulaciones aplicadas', async () => {
    const response = await request(app).get('/stats').set(auth(tokenA));

    expect(response.body.conversion).toEqual({
      aplicadas: 4,
      con_respuesta: 3,
      con_entrevista: 2,
      con_oferta: 1,
      tasa_respuesta: 0.75,
      tasa_entrevista: 0.5,
      tasa_oferta: 0.25,
    });
  });

  it('resume entrevistas y contactos', async () => {
    const response = await request(app).get('/stats').set(auth(tokenA));

    expect(response.body.entrevistas).toEqual({
      total: 3,
      proximas: 1,
      pasadas: 2,
      por_resultado: { pendiente: 1, paso: 1, no_paso: 1 },
    });
    expect(response.body.contactos.total).toBe(2);
  });

  it('devuelve 6 meses e incluye el mes actual', async () => {
    const response = await request(app).get('/stats').set(auth(tokenA));
    const meses = response.body.por_mes as Array<{
      mes: string;
      postulaciones: number;
    }>;

    expect(meses).toHaveLength(6);
    expect(meses.at(-1)?.mes).toBe(new Date().toISOString().slice(0, 7));
    expect(
      meses.reduce((total, mes) => total + mes.postulaciones, 0),
    ).toBe(6);
  });

  it('aísla las estadísticas entre usuarios', async () => {
    await crearPostulacion(tokenB, { empresa: 'Solo B', puesto: 'Test' });

    const response = await request(app).get('/stats').set(auth(tokenB));

    expect(response.body.resumen.total).toBe(1);
    expect(response.body.conversion.aplicadas).toBe(0);
    expect(response.body.conversion.tasa_respuesta).toBe(0);
  });

  it('calcula el tiempo medio hasta aplicar', async () => {
    const id = await crearPostulacion(tokenB, {
      empresa: 'Tiempo',
      puesto: 'Test',
    });

    await pool.query(
      `UPDATE applications SET created_at = now() - interval '3 days'
       WHERE id = $1`,
      [id],
    );
    await cambiarEstado(tokenB, id, 'aplicado');

    const response = await request(app).get('/stats').set(auth(tokenB));

    expect(response.body.tiempos.dias_hasta_aplicar).toBeGreaterThan(2.9);
    expect(response.body.tiempos.dias_hasta_aplicar).toBeLessThan(3.1);
  });
});

describe('GET /public/stats', () => {
  it('devuelve agregados sin datos personales y con caché', async () => {
    const response = await request(app).get('/public/stats');

    expect(response.status).toBe(200);
    expect(Object.keys(response.body).sort()).toEqual([
      'actualizado_en',
      'empresas',
      'entrevistas',
      'ofertas',
      'postulaciones',
    ]);
    expect(response.body.postulaciones).toBeGreaterThanOrEqual(8);
    expect(response.body.entrevistas).toBeGreaterThanOrEqual(3);
    expect(response.body.ofertas).toBeGreaterThanOrEqual(1);
    expect(response.body.empresas).toBeGreaterThanOrEqual(1);
    expect(response.headers['cache-control']).toContain('max-age=60');
    expect(response.body).not.toHaveProperty('email');
    expect(response.body).not.toHaveProperty('usuarios');
  });

  it('acotado a una cuenta (COUNTER_USER_EMAIL) solo suma las suyas', async () => {
    const user = await pool.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [emailA],
    );
    const userId = user.rows[0]!.id;

    const esperadas = await pool.query<{
      postulaciones: number;
      entrevistas: number;
      ofertas: number;
      empresas: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM applications WHERE user_id = $1) AS postulaciones,
         (SELECT COUNT(*)::int FROM interviews i
          JOIN applications a ON a.id = i.application_id
          WHERE a.user_id = $1) AS entrevistas,
         (SELECT COUNT(*)::int FROM applications
          WHERE user_id = $1 AND estado = 'oferta') AS ofertas,
         (SELECT COUNT(DISTINCT empresa)::int FROM applications
          WHERE user_id = $1) AS empresas`,
      [userId],
    );

    const scoped = await getPublicStats(emailA);
    const expected = esperadas.rows[0]!;

    expect(scoped.postulaciones).toBe(expected.postulaciones);
    expect(scoped.entrevistas).toBe(expected.entrevistas);
    expect(scoped.ofertas).toBe(expected.ofertas);
    expect(scoped.empresas).toBe(expected.empresas);

    const global = await getPublicStats(null);

    expect(global.postulaciones).toBeGreaterThanOrEqual(scoped.postulaciones);
  });

  it('acotado a un correo sin cuenta devuelve ceros', async () => {
    const scoped = await getPublicStats('nadie-sin-cuenta@example.com');

    expect(scoped.postulaciones).toBe(0);
    expect(scoped.entrevistas).toBe(0);
    expect(scoped.ofertas).toBe(0);
    expect(scoped.empresas).toBe(0);
  });
});
