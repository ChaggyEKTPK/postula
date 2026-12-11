import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { DEMO_MAX_APPLICATIONS } from '../../src/lib/demo.js';
import { auth, crearUsuario } from '../helpers.js';

/**
 * Tests de la Fase 2: búsqueda con filtros y conversión de borrador a
 * postulación.
 *
 * Los borradores se insertan directo en la base (la importación por URL ya
 * se prueba en `import.test.ts`); aquí interesa el listado filtrado y el
 * vínculo borrador → postulación.
 */

const sufijo = Date.now();
let tokenA = '';
let tokenB = '';
let tokenDemo = '';
let contador = 0;

type BorradorInput = {
  email: string;
  title?: string;
  company?: string | null;
  location?: string | null;
  modality?: string | null;
  description?: string | null;
  url?: string;
  finalUrl?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  currency?: string | null;
  daysAgo?: number;
};

/** Inserta un borrador para el usuario del correo y devuelve su id. */
async function insertBorrador(input: BorradorInput): Promise<string> {
  contador += 1;

  const user = await pool.query<{ id: string }>(
    'SELECT id FROM users WHERE email = $1',
    [input.email],
  );
  const userId = user.rows[0]!.id;
  const url =
    input.url ?? `https://93.184.216.1/vacante/${sufijo}-${contador}`;

  const result = await pool.query<{ id: string }>(
    `INSERT INTO job_postings (
       user_id, url, final_url, title, company, location, modality,
       description, salary_min, salary_max, currency, origin, created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'json-ld',
             now() - make_interval(days => $12))
     RETURNING id`,
    [
      userId,
      url,
      input.finalUrl ?? null,
      input.title ?? 'Backend Developer',
      // `undefined` = no indicado; `null` explícito manda (empresa desconocida).
      input.company !== undefined ? input.company : 'Acme',
      input.location !== undefined ? input.location : 'CDMX',
      input.modality !== undefined ? input.modality : 'remoto',
      input.description ?? 'Buscamos backend con Node.',
      input.salaryMin ?? null,
      input.salaryMax ?? null,
      input.currency ?? null,
      input.daysAgo ?? 0,
    ],
  );

  return result.rows[0]!.id;
}

/** Fecha ISO `YYYY-MM-DD` de hace N días, para los filtros desde/hasta. */
function fechaHace(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

// Prefijo distinto al de import.test.ts: ambos archivos corren en paralelo
// y un sufijo de milisegundo compartido crearía el mismo usuario en los dos.
const emailA = `test-jobpostings2-a-${sufijo}@example.com`;
const emailB = `test-jobpostings2-b-${sufijo}@example.com`;
const emailDemo = `test-jobpostings2-demo-${sufijo}@demo.postula.local`;

beforeAll(async () => {
  tokenA = await crearUsuario(emailA);
  tokenB = await crearUsuario(emailB);
  tokenDemo = await crearUsuario(emailDemo);
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [
    'test-jobpostings2-%',
  ]);
  await pool.end();
});

describe('GET /job-postings con filtros', () => {
  it('filtra por empresa, texto, modalidad, ubicación y fechas', async () => {
    await insertBorrador({
      email: emailA,
      title: 'Backend Node',
      company: 'Acme',
      modality: 'remoto',
      location: 'CDMX',
      description: 'Node y PostgreSQL',
      daysAgo: 10,
    });
    await insertBorrador({
      email: emailA,
      title: 'Frontend React',
      company: 'Globant',
      modality: 'hibrido',
      location: 'Guadalajara',
      description: 'React y CSS',
      daysAgo: 5,
    });
    await insertBorrador({
      email: emailA,
      title: 'Data Engineer',
      company: 'Acme',
      modality: 'presencial',
      location: 'CDMX',
      description: 'SQL y pipelines',
      daysAgo: 1,
    });

    const titulos = async (query: string): Promise<string[]> => {
      const response = await request(app)
        .get(`/job-postings${query}`)
        .set(auth(tokenA));

      expect(response.status).toBe(200);
      return response.body.jobPostings.map(
        (borrador: { title: string }) => borrador.title,
      );
    };

    // Sin filtros: los más recientes primero.
    expect(await titulos('')).toEqual([
      'Data Engineer',
      'Frontend React',
      'Backend Node',
    ]);
    // Parcial y sin distinción de mayúsculas.
    expect(await titulos('?empresa=acme')).toEqual([
      'Data Engineer',
      'Backend Node',
    ]);
    // q busca en título, empresa y descripción.
    expect(await titulos('?q=react')).toEqual(['Frontend React']);
    expect(await titulos('?modalidad=remoto')).toEqual(['Backend Node']);
    expect(await titulos('?ubicacion=cdmx')).toEqual([
      'Data Engineer',
      'Backend Node',
    ]);
    // Ventana de 6 a 2 días atrás: solo queda el de hace 5 días.
    expect(
      await titulos(`?desde=${fechaHace(6)}&hasta=${fechaHace(2)}`),
    ).toEqual(['Frontend React']);
    // Combinados.
    expect(await titulos('?q=acme&modalidad=presencial')).toEqual([
      'Data Engineer',
    ]);
  });

  it('mantiene la paginación keyset con filtros activos', async () => {
    const primera = await request(app)
      .get('/job-postings?empresa=acme&limit=1')
      .set(auth(tokenA));

    expect(primera.body.jobPostings).toHaveLength(1);
    expect(primera.body.nextCursor).toEqual(expect.any(String));

    const segunda = await request(app)
      .get(
        `/job-postings?empresa=acme&limit=1&cursor=${encodeURIComponent(primera.body.nextCursor)}`,
      )
      .set(auth(tokenA));

    expect(segunda.body.jobPostings).toHaveLength(1);
    expect(segunda.body.nextCursor).toBeNull();
    expect(segunda.body.jobPostings[0].id).not.toBe(
      primera.body.jobPostings[0].id,
    );
  });
});

describe('POST /job-postings/:id/applications', () => {
  it('convierte el borrador en postulación enlazada y responde 201', async () => {
    const id = await insertBorrador({
      email: emailA,
      title: 'Backend Developer',
      company: 'Acme',
      location: 'CDMX',
      modality: 'remoto',
      description: 'Buscamos backend con Node.',
      salaryMin: 40000,
      salaryMax: 60000,
      currency: 'MXN',
      finalUrl: 'https://93.184.216.1/final/backend',
    });

    const response = await request(app)
      .post(`/job-postings/${id}/applications`)
      .set(auth(tokenA));

    expect(response.status).toBe(201);
    expect(response.body.application.empresa).toBe('Acme');
    expect(response.body.application.puesto).toBe('Backend Developer');
    expect(response.body.application.url).toBe(
      'https://93.184.216.1/final/backend',
    );
    expect(response.body.application.modalidad).toBe('remoto');
    expect(response.body.application.salario_min).toBe(40000);
    expect(response.body.application.salario_max).toBe(60000);
    expect(response.body.application.estado).toBe('guardada');
    expect(response.body.application.job_posting_id).toBe(id);

    const detalle = await request(app)
      .get(`/applications/${response.body.application.id}`)
      .set(auth(tokenA));

    expect(detalle.body.application.job_posting_id).toBe(id);
    expect(detalle.body.events).toHaveLength(1);

    const borrador = await request(app)
      .get(`/job-postings/${id}`)
      .set(auth(tokenA));

    expect(borrador.body.jobPosting.converted_at).toEqual(expect.any(String));
  });

  it('convierte por segunda vez devolviendo la misma postulación con 200', async () => {
    const id = await insertBorrador({ email: emailA });

    const primera = await request(app)
      .post(`/job-postings/${id}/applications`)
      .set(auth(tokenA));

    expect(primera.status).toBe(201);

    const segunda = await request(app)
      .post(`/job-postings/${id}/applications`)
      .set(auth(tokenA));

    expect(segunda.status).toBe(200);
    expect(segunda.body.application.id).toBe(primera.body.application.id);
  });

  it('usa el host de la URL como empresa cuando el borrador no la trae', async () => {
    const id = await insertBorrador({
      email: emailA,
      company: null,
      url: 'https://www.empleos.example.org/trabajo/9',
    });

    const response = await request(app)
      .post(`/job-postings/${id}/applications`)
      .set(auth(tokenA));

    expect(response.status).toBe(201);
    expect(response.body.application.empresa).toBe('empleos.example.org');
    expect(response.body.application.url).toBe(
      'https://www.empleos.example.org/trabajo/9',
    );
  });

  it('responde 404 si el borrador es ajeno o no existe', async () => {
    const id = await insertBorrador({ email: emailA });

    const ajena = await request(app)
      .post(`/job-postings/${id}/applications`)
      .set(auth(tokenB));

    expect(ajena.status).toBe(404);

    const inexistente = await request(app)
      .post('/job-postings/00000000-0000-4000-8000-000000000000/applications')
      .set(auth(tokenA));

    expect(inexistente.status).toBe(404);
  });

  it('responde 403 si la cuenta demo alcanzó el máximo de postulaciones', async () => {
    const id = await insertBorrador({ email: emailDemo });

    const demo = await pool.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [emailDemo],
    );
    const userId = demo.rows[0]!.id;

    await pool.query(
      `INSERT INTO applications (user_id, empresa, puesto)
       SELECT $1, 'Demo', 'Puesto ' || g FROM generate_series(1, $2) AS g`,
      [userId, DEMO_MAX_APPLICATIONS],
    );

    const response = await request(app)
      .post(`/job-postings/${id}/applications`)
      .set(auth(tokenDemo));

    expect(response.status).toBe(403);
    expect(response.body.error).toContain('cuenta demo');
  });
});
