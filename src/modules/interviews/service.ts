import { pool } from '../../db/pool.js';
import { BadRequestError, NotFoundError } from '../../lib/errors.js';
import { ensureApplicationOwned } from '../../lib/ownership.js';
import { decodeCursor, encodeCursor } from '../../lib/pagination.js';
import type { PaginationQuery } from '../../lib/pagination.js';
import { buildUpdateSet } from '../../lib/sql.js';
import type {
  CreateInterviewInput,
  UpdateInterviewInput,
} from './schemas.js';

/**
 * Lógica de negocio de entrevistas.
 *
 * Mismo ownership en dos niveles que contactos: la entrevista pertenece a una
 * postulación y la postulación al usuario. Todo lo ajeno responde 404.
 */

const COLUMNS = `id, application_id, etapa, fecha, modalidad, entrevistador,
  notas, resultado, created_at, updated_at`;

/** Columnas editables por `PATCH .../interviews/:interviewId` (allowlist). */
const UPDATE_COLUMNS = [
  'etapa',
  'fecha',
  'modalidad',
  'entrevistador',
  'notas',
  'resultado',
] as const;

export type Interview = {
  id: string;
  application_id: string;
  etapa: string;
  fecha: Date;
  modalidad: string | null;
  entrevistador: string | null;
  notas: string | null;
  resultado: 'pendiente' | 'paso' | 'no_paso';
  created_at: Date;
  updated_at: Date;
};

export type ListInterviewsResult = {
  interviews: Interview[];
  nextCursor: string | null;
};

/** Lista las entrevistas ordenadas por fecha: las próximas primero. */
export async function listInterviews(
  userId: string,
  applicationId: string,
  query: PaginationQuery,
): Promise<ListInterviewsResult> {
  await ensureApplicationOwned(userId, applicationId);

  const params: unknown[] = [applicationId];
  let cursorCondition = '';

  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);

    params.push(cursor.value);
    const fecha = `$${params.length}`;
    params.push(cursor.id);
    const id = `$${params.length}`;

    cursorCondition = `AND (date_trunc('milliseconds', fecha), id) > (${fecha}::timestamptz, ${id}::uuid)`;
  }

  params.push(query.limit + 1);
  const limit = `$${params.length}`;

  const result = await pool.query<Interview>(
    `SELECT ${COLUMNS}
     FROM interviews
     WHERE application_id = $1 ${cursorCondition}
     ORDER BY date_trunc('milliseconds', fecha) ASC, id ASC
     LIMIT ${limit}`,
    params,
  );

  const hasMore = result.rows.length > query.limit;
  const interviews = hasMore ? result.rows.slice(0, query.limit) : result.rows;
  const last = interviews.at(-1);

  return {
    interviews,
    nextCursor:
      hasMore && last ? encodeCursor(last.fecha, last.id) : null,
  };
}

/** Crea la entrevista comprobando el ownership en la misma consulta. */
export async function createInterview(
  userId: string,
  applicationId: string,
  input: CreateInterviewInput,
): Promise<Interview> {
  const result = await pool.query<Interview>(
    `INSERT INTO interviews (
       application_id, etapa, fecha, modalidad, entrevistador, notas, resultado
     )
     SELECT $1, $2, $3, $4, $5, $6, $7
     WHERE EXISTS (
       SELECT 1 FROM applications WHERE id = $1 AND user_id = $8
     )
     RETURNING ${COLUMNS}`,
    [
      applicationId,
      input.etapa,
      input.fecha,
      input.modalidad ?? null,
      input.entrevistador ?? null,
      input.notas ?? null,
      input.resultado,
      userId,
    ],
  );

  const interview = result.rows[0];

  if (!interview) {
    throw new NotFoundError('Postulación no encontrada');
  }

  return interview;
}

/** Actualiza campos editables; el ownership se comprueba en el mismo `UPDATE`. */
export async function updateInterview(
  userId: string,
  applicationId: string,
  interviewId: string,
  input: UpdateInterviewInput,
): Promise<Interview> {
  const params: unknown[] = [interviewId, applicationId];

  const { assignments, values } = buildUpdateSet(
    input,
    UPDATE_COLUMNS,
    params.length + 1,
  );

  params.push(...values);

  if (assignments.length === 0) {
    throw new BadRequestError('Envía al menos un campo para actualizar');
  }

  params.push(userId);
  const userIdParam = `$${params.length}`;

  const result = await pool.query<Interview>(
    `UPDATE interviews
     SET ${assignments.join(', ')}
     WHERE id = $1
       AND application_id = $2
       AND EXISTS (
         SELECT 1 FROM applications
         WHERE id = $2 AND user_id = ${userIdParam}
       )
     RETURNING ${COLUMNS}`,
    params,
  );

  const interview = result.rows[0];

  if (!interview) {
    throw new NotFoundError('Entrevista no encontrada');
  }

  return interview;
}

/** Borra la entrevista del usuario. */
export async function deleteInterview(
  userId: string,
  applicationId: string,
  interviewId: string,
): Promise<void> {
  const result = await pool.query(
    `DELETE FROM interviews
     WHERE id = $1
       AND application_id = $2
       AND EXISTS (
         SELECT 1 FROM applications
         WHERE id = $2 AND user_id = $3
       )`,
    [interviewId, applicationId, userId],
  );

  if (result.rowCount === 0) {
    throw new NotFoundError('Entrevista no encontrada');
  }
}
