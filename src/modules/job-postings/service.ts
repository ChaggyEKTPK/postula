import { pool } from '../../db/pool.js';
import {
  DEMO_MAX_JOB_POSTINGS,
  isDemoUser,
} from '../../lib/demo.js';
import {
  ForbiddenError,
  NotFoundError,
  UnprocessableError,
} from '../../lib/errors.js';
import { decodeCursor, encodeCursor } from '../../lib/pagination.js';
import type { PaginationQuery } from '../../lib/pagination.js';
import { fetchPublicHtml, normalizeUrl } from './fetch.js';
import type { JobPostingModality } from './parse.js';
import { parseJobPosting } from './parse.js';

/**
 * Lógica de negocio de vacantes importadas.
 *
 * Una `job_posting` es un borrador del usuario: se importa desde una URL
 * pública, se guarda tal como vino y en la Fase 2 podrá convertirse en
 * postulación. El ownership es directo (`user_id` en la misma tabla) y
 * cualquier id ajeno responde 404, igual que si no existiera.
 */

const COLUMNS = `id, user_id, url, final_url, title, company, location,
  modality, employment_type, description, salary_min, salary_max, currency,
  posted_at, origin, created_at, updated_at`;

export type JobPosting = {
  id: string;
  user_id: string;
  url: string;
  final_url: string | null;
  title: string;
  company: string | null;
  location: string | null;
  modality: JobPostingModality | null;
  employment_type: string | null;
  description: string | null;
  salary_min: number | null;
  salary_max: number | null;
  currency: string | null;
  posted_at: Date | null;
  origin: 'json-ld' | 'open-graph';
  created_at: Date;
  updated_at: Date;
};

export type ListJobPostingsResult = {
  jobPostings: JobPosting[];
  nextCursor: string | null;
};

/**
 * Importa (o reimporta) la vacante de una URL pública.
 *
 * La reimportación de la misma URL del mismo usuario actualiza el borrador
 * en vez de duplicarlo: la clave única `(user_id, url)` y el `ON CONFLICT`
 * lo garantizan en una sola consulta. La respuesta distingue si la fila se
 * creó (`201`) o se actualizó (`200`) con el truco `(xmax = 0)`.
 *
 * La descarga y el parseo ocurren antes de tocar la base: si la URL falla
 * (502) o no trae vacante (422) no queda ningún borrador a medias.
 */
export async function importJobPosting(
  userId: string,
  rawUrl: string,
): Promise<{ jobPosting: JobPosting; created: boolean }> {
  const url = normalizeUrl(rawUrl);

  // Tope demo. Reimportar una URL ya guardada no cuenta como nueva, así que
  // primero se mira si existe; el tope solo frena borradores nuevos. La
  // comprobación va antes de descargar para no gastar red en un 403.
  if (await isDemoUser(userId)) {
    const existing = await pool.query(
      'SELECT 1 FROM job_postings WHERE user_id = $1 AND url = $2',
      [userId, url],
    );

    if (existing.rowCount === 0) {
      const count = await pool.query<{ total: number }>(
        'SELECT COUNT(*)::int AS total FROM job_postings WHERE user_id = $1',
        [userId],
      );

      if (count.rows[0]!.total >= DEMO_MAX_JOB_POSTINGS) {
        throw new ForbiddenError(
          `La cuenta demo alcanzó el máximo de ${DEMO_MAX_JOB_POSTINGS} vacantes importadas`,
        );
      }
    }
  }

  const { html, finalUrl } = await fetchPublicHtml(url);
  const parsed = parseJobPosting(html);

  if (!parsed) {
    throw new UnprocessableError(
      'No se encontró información de vacante en la URL',
    );
  }

  const result = await pool.query<JobPosting & { inserted: boolean }>(
    `INSERT INTO job_postings (
       user_id, url, final_url, title, company, location, modality,
       employment_type, description, salary_min, salary_max, currency,
       posted_at, origin
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (user_id, url) DO UPDATE SET
       final_url = EXCLUDED.final_url,
       title = EXCLUDED.title,
       company = EXCLUDED.company,
       location = EXCLUDED.location,
       modality = EXCLUDED.modality,
       employment_type = EXCLUDED.employment_type,
       description = EXCLUDED.description,
       salary_min = EXCLUDED.salary_min,
       salary_max = EXCLUDED.salary_max,
       currency = EXCLUDED.currency,
       posted_at = EXCLUDED.posted_at,
       origin = EXCLUDED.origin
     RETURNING ${COLUMNS}, (xmax = 0) AS inserted`,
    [
      userId,
      url,
      finalUrl,
      parsed.title,
      parsed.company,
      parsed.location,
      parsed.modality,
      parsed.employmentType,
      parsed.description,
      parsed.salaryMin,
      parsed.salaryMax,
      parsed.currency,
      parsed.postedAt,
      parsed.origin,
    ],
  );

  const { inserted, ...jobPosting } = result.rows[0]!;

  return { jobPosting, created: inserted };
}

/** Devuelve un borrador del usuario; ajeno o inexistente responde 404. */
export async function getJobPosting(
  userId: string,
  jobPostingId: string,
): Promise<JobPosting> {
  const result = await pool.query<JobPosting>(
    `SELECT ${COLUMNS}
     FROM job_postings
     WHERE id = $1 AND user_id = $2`,
    [jobPostingId, userId],
  );

  const jobPosting = result.rows[0];

  if (!jobPosting) {
    throw new NotFoundError('Vacante no encontrada');
  }

  return jobPosting;
}

/**
 * Lista los borradores del usuario, del más reciente al más antiguo.
 *
 * Paginación keyset descendente (`limit`/`cursor`), igual que el listado de
 * postulaciones: una fila de más para saber si hay página siguiente.
 */
export async function listJobPostings(
  userId: string,
  query: PaginationQuery,
): Promise<ListJobPostingsResult> {
  const params: unknown[] = [userId];
  let cursorCondition = '';

  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);

    params.push(cursor.value);
    const createdAt = `$${params.length}`;
    params.push(cursor.id);
    const id = `$${params.length}`;

    cursorCondition = `AND (date_trunc('milliseconds', created_at), id) < (${createdAt}::timestamptz, ${id}::uuid)`;
  }

  params.push(query.limit + 1);
  const limit = `$${params.length}`;

  const result = await pool.query<JobPosting>(
    `SELECT ${COLUMNS}
     FROM job_postings
     WHERE user_id = $1 ${cursorCondition}
     ORDER BY date_trunc('milliseconds', created_at) DESC, id DESC
     LIMIT ${limit}`,
    params,
  );

  const hasMore = result.rows.length > query.limit;
  const jobPostings = hasMore
    ? result.rows.slice(0, query.limit)
    : result.rows;
  const last = jobPostings.at(-1);

  return {
    jobPostings,
    nextCursor:
      hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  };
}
