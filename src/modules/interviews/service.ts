import { pool } from '../../db/pool.js';
import {
  DEMO_MAX_INTERVIEWS_PER_APPLICATION,
} from '../../lib/demo.js';
import { isDemoUser } from '../../db/demo.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { ensureApplicationOwned } from '../../db/ownership.js';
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

/**
 * Lista las entrevistas ordenadas por fecha ascendente: las próximas primero.
 *
 * Paginación keyset por (`fecha`, `id`) con cursor opaco; primero se
 * verifica el ownership de la postulación (404 si es ajena), igual que en
 * el listado de contactos.
 */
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

/**
 * Crea una entrevista comprobando el ownership en la misma consulta.
 *
 * El `INSERT ... SELECT ... WHERE EXISTS` solo inserta si la postulación
 * pertenece al usuario; si no, no crea nada (404). Crear una entrevista
 * NO cambia el estado de la postulación: eso es explícito con
 * `PATCH /applications/:id/estado`.
 */
export async function createInterview(
  userId: string,
  applicationId: string,
  input: CreateInterviewInput,
): Promise<Interview> {
  // Tope demo por postulación (mismo criterio que en contactos): solo en
  // cuentas demo se cuenta antes de crear, tras verificar el ownership.
  if (await isDemoUser(userId)) {
    await ensureApplicationOwned(userId, applicationId);

    const count = await pool.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM interviews WHERE application_id = $1',
      [applicationId],
    );

    if (count.rows[0]!.total >= DEMO_MAX_INTERVIEWS_PER_APPLICATION) {
      throw new ForbiddenError(
        `La cuenta demo alcanzó el máximo de ${DEMO_MAX_INTERVIEWS_PER_APPLICATION} entrevistas por postulación`,
      );
    }
  }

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

/**
 * Actualiza los campos editables enviados de una entrevista (al menos uno).
 *
 * El `UPDATE ... WHERE EXISTS` comprueba el ownership de la postulación en
 * la misma consulta. Cambiar la `fecha` aquí no modifica el estado de la
 * postulación: el estado solo cambia con `PATCH /applications/:id/estado`.
 */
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

/**
 * Borra una entrevista de una postulación del usuario.
 *
 * El ownership se comprueba en el mismo `DELETE` con `WHERE EXISTS`; si no
 * borró ninguna fila (no existe o es ajena), lanza 404 sin filtrar el motivo.
 */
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
