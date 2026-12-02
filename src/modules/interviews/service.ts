import { pool } from '../../db/pool.js';
import { BadRequestError, NotFoundError } from '../../lib/errors.js';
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

async function ensureApplicationOwned(
  userId: string,
  applicationId: string,
): Promise<void> {
  const result = await pool.query(
    'SELECT 1 FROM applications WHERE id = $1 AND user_id = $2',
    [applicationId, userId],
  );

  if (result.rowCount === 0) {
    throw new NotFoundError('Postulación no encontrada');
  }
}

/** Lista las entrevistas ordenadas por fecha: las próximas primero. */
export async function listInterviews(
  userId: string,
  applicationId: string,
): Promise<Interview[]> {
  await ensureApplicationOwned(userId, applicationId);

  const result = await pool.query<Interview>(
    `SELECT ${COLUMNS}
     FROM interviews
     WHERE application_id = $1
     ORDER BY fecha ASC, id ASC`,
    [applicationId],
  );

  return result.rows;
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
  const fields: string[] = [];
  const params: unknown[] = [interviewId, applicationId];

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) {
      continue;
    }

    params.push(value);
    fields.push(`${key} = $${params.length}`);
  }

  if (fields.length === 0) {
    throw new BadRequestError('Envía al menos un campo para actualizar');
  }

  params.push(userId);
  const userIdParam = `$${params.length}`;

  const result = await pool.query<Interview>(
    `UPDATE interviews
     SET ${fields.join(', ')}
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
