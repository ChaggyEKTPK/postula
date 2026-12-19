import { pool } from '../../db/pool.js';
import { withTransaction } from '../../db/transaction.js';
import {
  DEMO_MAX_JOB_POSTINGS,
} from '../../lib/demo.js';
import { isDemoUser } from '../../db/demo.js';
import {
  ForbiddenError,
  NotFoundError,
  UnprocessableError,
} from '../../lib/errors.js';
import { decodeCursor, encodeCursor } from '../../lib/pagination.js';
import { rethrowCheckViolation } from '../../lib/pg-errors.js';
import {
  APPLICATION_COLUMNS,
  createApplicationRecord,
} from '../applications/service.js';
import type { Application } from '../applications/service.js';
import type { ListJobPostingsQuery } from './schemas.js';
import { fetchPublicHtml, normalizeUrl } from './fetch.js';
import type { JobPostingModality } from './parse.js';
import { parseJobPosting } from './parse.js';

/**
 * Lógica de negocio de vacantes importadas.
 *
 * Una `job_posting` es un borrador del usuario: se importa desde una URL
 * pública, se guarda tal como vino y puede convertirse en postulación
 * (`convertJobPosting`). El ownership es directo (`user_id` en la misma
 * tabla) y cualquier id ajeno responde 404, igual que si no existiera.
 */

// `user_id` se excluye a propósito, igual que en applications: es el id
// interno del dueño y no aporta nada al cliente (ya va autenticado).
const COLUMNS = `id, url, final_url, title, company, location,
  modality, employment_type, description, salary_min, salary_max, currency,
  posted_at, origin, converted_at, created_at, updated_at`;

/** `%` y `_` son comodines de ILIKE; si el usuario los escribe, son literales. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/** Host de una URL sin `www.`, para la empresa cuando el borrador no la trae. */
function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || 'Sin empresa';
  } catch {
    return 'Sin empresa';
  }
}

export type JobPosting = {
  id: string;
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
  converted_at: Date | null;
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
 * Convierte un borrador en postulación, una sola vez.
 *
 * Todo ocurre en una transacción con el borrador bloqueado (`FOR UPDATE`):
 * si ya existe una postulación con este `job_posting_id`, se devuelve esa
 * (`created: false`, la ruta responde 200) en vez de duplicarla; el índice
 * único parcial de la migración 005 es la segunda barrera. La primera
 * conversión crea la postulación con `createApplicationRecord` (misma
 * creación y evento inicial que el alta manual, incluido el tope demo),
 * copia los campos extraídos y guarda en `applications.url` la URL final
 * de la vacante para poder volver a ella. Si el borrador no trae empresa,
 * se usa el host de la URL. Al terminar marca `converted_at`.
 */
export async function convertJobPosting(
  userId: string,
  jobPostingId: string,
): Promise<{ application: Application; created: boolean }> {
  try {
    return await withTransaction(async (client) => {
      const found = await client.query<JobPosting>(
        `SELECT ${COLUMNS}
         FROM job_postings
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [jobPostingId, userId],
      );

      const posting = found.rows[0];

      if (!posting) {
        throw new NotFoundError('Vacante no encontrada');
      }

      const existing = await client.query<Application>(
        `SELECT ${APPLICATION_COLUMNS}
         FROM applications
         WHERE job_posting_id = $1 AND user_id = $2`,
        [posting.id, userId],
      );

      if (existing.rows[0]) {
        if (!posting.converted_at) {
          await client.query(
            'UPDATE job_postings SET converted_at = now() WHERE id = $1',
            [posting.id],
          );
        }

        return { application: existing.rows[0], created: false };
      }

      const sourceUrl = posting.final_url ?? posting.url;

      const application = await createApplicationRecord(
        client,
        userId,
        {
          empresa: (posting.company ?? hostnameOf(sourceUrl)).slice(0, 200),
          puesto: posting.title.slice(0, 200),
          url: sourceUrl.slice(0, 2048),
          modalidad: posting.modality,
          ubicacion: posting.location?.slice(0, 200) ?? null,
          salario_min: posting.salary_min,
          salario_max: posting.salary_max,
          moneda: posting.currency ?? 'MXN',
          estado: 'guardada',
          fuente: 'Importada por URL',
          notas: posting.description?.slice(0, 5000) ?? null,
          aplicado_en: null,
        },
        posting.id,
      );

      await client.query(
        'UPDATE job_postings SET converted_at = now() WHERE id = $1',
        [posting.id],
      );

      return { application, created: true };
    });
  } catch (error) {
    rethrowCheckViolation(error, 'Datos inválidos para la postulación');
  }
}

/**
 * Lista los borradores del usuario con filtros, del más reciente al más
 * antiguo.
 *
 * Filtros parciales con `ILIKE` escapado (`q` busca en título, empresa y
 * descripción) y paginación keyset descendente (`limit`/`cursor`), igual
 * que el listado de postulaciones: una fila de más para saber si hay
 * página siguiente sin ejecutar un `COUNT`.
 */
export async function listJobPostings(
  userId: string,
  query: ListJobPostingsQuery,
): Promise<ListJobPostingsResult> {
  const conditions = ['user_id = $1'];
  const params: unknown[] = [userId];

  if (query.q) {
    params.push(`%${escapeLike(query.q)}%`);
    const placeholder = `$${params.length}`;
    conditions.push(
      `(title ILIKE ${placeholder} ESCAPE '\\' OR company ILIKE ${placeholder} ESCAPE '\\' OR description ILIKE ${placeholder} ESCAPE '\\')`,
    );
  }

  if (query.empresa) {
    params.push(`%${escapeLike(query.empresa)}%`);
    conditions.push(`company ILIKE $${params.length} ESCAPE '\\'`);
  }

  if (query.modalidad) {
    params.push(query.modalidad);
    conditions.push(`modality = $${params.length}`);
  }

  if (query.ubicacion) {
    params.push(`%${escapeLike(query.ubicacion)}%`);
    conditions.push(`location ILIKE $${params.length} ESCAPE '\\'`);
  }

  if (query.desde) {
    params.push(query.desde);
    conditions.push(`created_at >= $${params.length}::date`);
  }

  if (query.hasta) {
    params.push(query.hasta);
    conditions.push(`created_at < ($${params.length}::date + 1)`);
  }

  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);

    params.push(cursor.value);
    const createdAt = `$${params.length}`;
    params.push(cursor.id);
    const id = `$${params.length}`;

    conditions.push(
      `(date_trunc('milliseconds', created_at), id) < (${createdAt}::timestamptz, ${id}::uuid)`,
    );
  }

  params.push(query.limit + 1);
  const limit = `$${params.length}`;

  const result = await pool.query<JobPosting>(
    `SELECT ${COLUMNS}
     FROM job_postings
     WHERE ${conditions.join(' AND ')}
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
