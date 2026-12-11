import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/db/pool.js';
import { DEMO_MAX_JOB_POSTINGS } from '../../src/lib/demo.js';
import { auth, crearUsuario } from '../helpers.js';

/**
 * Tests de integración de la importación por URL.
 *
 * `fetch` se sustituye por un stub: la suite no depende de la red ni de que
 * un portal real responda. Las URLs usan la IP literal pública 93.184.216.1
 * para que la guarda anti-SSRF no necesite resolver DNS de verdad.
 */

const PUBLIC_URL = 'https://93.184.216.1/vacante/1';
const REDIRECT_TARGET = 'https://93.184.216.1/vacante/final';

const sufijo = Date.now();
let tokenA = '';
let tokenB = '';
let tokenDemo = '';

const fetchMock = vi.fn();

/** HTML mínimo con un JobPosting JSON-LD del título indicado. */
function jobHtml(title: string): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title,
    hiringOrganization: { '@type': 'Organization', name: 'Acme SA' },
    jobLocationType: 'TELECOMMUTE',
  };

  return `<html><head><title>Portal</title><script type="application/ld+json">${JSON.stringify(data)}</script></head><body></body></html>`;
}

/** Respuesta HTML 200 (o el status indicado) para el stub de fetch. */
function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

beforeAll(async () => {
  tokenA = await crearUsuario(`test-jobpostings-a-${sufijo}@example.com`);
  tokenB = await crearUsuario(`test-jobpostings-b-${sufijo}@example.com`);
  tokenDemo = await crearUsuario(
    `test-jobpostings-demo-${sufijo}@demo.postula.local`,
  );
});

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [
    'test-jobpostings-%',
  ]);
  await pool.end();
});

describe('POST /job-postings/import-url', () => {
  it('importa una vacante JSON-LD, la persiste y responde 201', async () => {
    fetchMock.mockResolvedValue(htmlResponse(jobHtml('Backend Developer')));

    const response = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: PUBLIC_URL });

    expect(response.status).toBe(201);
    expect(response.body.jobPosting.title).toBe('Backend Developer');
    expect(response.body.jobPosting.company).toBe('Acme SA');
    expect(response.body.jobPosting.modality).toBe('remoto');
    expect(response.body.jobPosting.origin).toBe('json-ld');
    expect(response.body.jobPosting.final_url).toBe(PUBLIC_URL);

    const id = response.body.jobPosting.id as string;

    const detalle = await request(app)
      .get(`/job-postings/${id}`)
      .set(auth(tokenA));

    expect(detalle.status).toBe(200);
    expect(detalle.body.jobPosting.id).toBe(id);
  });

  it('reimportar la misma URL actualiza el borrador y responde 200', async () => {
    fetchMock.mockResolvedValue(htmlResponse(jobHtml('Título original')));

    const primera = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: `${PUBLIC_URL}?v=1` });

    expect(primera.status).toBe(201);

    fetchMock.mockResolvedValue(htmlResponse(jobHtml('Título actualizado')));

    const segunda = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: `${PUBLIC_URL}?v=1` });

    expect(segunda.status).toBe(200);
    expect(segunda.body.jobPosting.id).toBe(primera.body.jobPosting.id);
    expect(segunda.body.jobPosting.title).toBe('Título actualizado');
  });

  it('sigue un redirect revalidando el destino público', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: REDIRECT_TARGET },
        }),
      )
      .mockResolvedValueOnce(htmlResponse(jobHtml('Vía redirect')));

    const response = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: 'https://93.184.216.1/ir-a-la-vacante' });

    expect(response.status).toBe(201);
    expect(response.body.jobPosting.final_url).toBe(REDIRECT_TARGET);
    expect(response.body.jobPosting.title).toBe('Vía redirect');
  });

  it('rechaza una URL interna sin siquiera descargar', async () => {
    const response = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: 'http://localhost:3000/vacante' });

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rechaza una IP privada literal sin descargar', async () => {
    const response = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: 'https://10.0.0.5/vacante' });

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('responde 502 si la descarga falla', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    const response = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: PUBLIC_URL });

    expect(response.status).toBe(502);
    expect(response.body.error).toBe('No se pudo descargar la URL indicada');
  });

  it('responde 502 si el sitio contesta un error', async () => {
    fetchMock.mockResolvedValue(htmlResponse('<html></html>', 500));

    const response = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: PUBLIC_URL });

    expect(response.status).toBe(502);
    expect(response.body.error).toBe('El sitio respondió 500');
  });

  it('responde 422 si la página no trae información de vacante', async () => {
    fetchMock.mockResolvedValue(
      htmlResponse('<html><head></head><body>Portada</body></html>'),
    );

    const response = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: PUBLIC_URL });

    expect(response.status).toBe(422);
  });

  it('responde 403 al superar el tope de borradores de una cuenta demo', async () => {
    const demo = await pool.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [`test-jobpostings-demo-${sufijo}@demo.postula.local`],
    );

    await pool.query(
      `INSERT INTO job_postings (user_id, url, title)
       SELECT $1, 'https://93.184.216.1/demo/' || g, 'Demo ' || g
       FROM generate_series(1, $2) AS g`,
      [demo.rows[0]!.id, DEMO_MAX_JOB_POSTINGS],
    );

    const response = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenDemo))
      .send({ url: 'https://93.184.216.1/demo/nueva' });

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exige autenticación', async () => {
    const response = await request(app)
      .post('/job-postings/import-url')
      .send({ url: PUBLIC_URL });

    expect(response.status).toBe(401);
  });
});

describe('GET /job-postings', () => {
  it('un borrador ajeno responde 404 y no aparece en el listado', async () => {
    fetchMock.mockResolvedValue(htmlResponse(jobHtml('Vacante de A')));

    const creada = await request(app)
      .post('/job-postings/import-url')
      .set(auth(tokenA))
      .send({ url: `${PUBLIC_URL}?owner=1` });

    expect(creada.status).toBe(201);

    const ajena = await request(app)
      .get(`/job-postings/${creada.body.jobPosting.id}`)
      .set(auth(tokenB));

    expect(ajena.status).toBe(404);

    const lista = await request(app)
      .get('/job-postings')
      .set(auth(tokenB));

    expect(lista.status).toBe(200);
    expect(lista.body.jobPostings).toEqual([]);
    expect(lista.body.nextCursor).toBeNull();
  });
});
