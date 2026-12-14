import { pool } from '../../db/pool.js';
import {
  DEMO_MAX_CHECKLIST_ITEMS_PER_APPLICATION,
} from '../../lib/demo.js';
import { isDemoUser } from '../../db/demo.js';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from '../../lib/errors.js';
import { ensureApplicationOwned } from '../../db/ownership.js';
import { buildUpdateSet } from '../../lib/sql.js';
import type {
  CreateChecklistItemInput,
  UpdateChecklistItemInput,
} from './schemas.js';

/**
 * Lógica de negocio del checklist de la postulación asistida.
 *
 * Ownership en dos niveles, igual que contactos y documentos. El listado
 * no pagina: un checklist humano es corto, y se devuelve completo ordenado
 * por `orden` para poder marcar pasos sin perder el contexto. La cuenta
 * demo sí tiene tope de pasos por postulación.
 */

const COLUMNS = `id, application_id, texto, completado, orden, created_at, updated_at`;

/** Columnas editables por PATCH (allowlist del SQL). */
const UPDATE_COLUMNS = ['texto', 'completado', 'orden'] as const;

export type ChecklistItem = {
  id: string;
  application_id: string;
  texto: string;
  completado: boolean;
  orden: number;
  created_at: Date;
  updated_at: Date;
};

export type ListChecklistResult = {
  checklistItems: ChecklistItem[];
};

/**
 * Lista completa del checklist de una postulación, por `orden` ascendente
 * (y fecha de creación como desempate).
 */
export async function listChecklistItems(
  userId: string,
  applicationId: string,
): Promise<ListChecklistResult> {
  await ensureApplicationOwned(userId, applicationId);

  const result = await pool.query<ChecklistItem>(
    `SELECT ${COLUMNS}
     FROM application_checklist_items
     WHERE application_id = $1
     ORDER BY orden ASC, date_trunc('milliseconds', created_at) ASC, id ASC`,
    [applicationId],
  );

  return { checklistItems: result.rows };
}

/**
 * Crea un paso del checklist.
 *
 * Sin `orden` explícito se coloca al final (máximo actual + 1). En cuentas
 * demo se corta al llegar al máximo de pasos por postulación.
 */
export async function createChecklistItem(
  userId: string,
  applicationId: string,
  input: CreateChecklistItemInput,
): Promise<ChecklistItem> {
  await ensureApplicationOwned(userId, applicationId);

  if (await isDemoUser(userId)) {
    const count = await pool.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM application_checklist_items WHERE application_id = $1',
      [applicationId],
    );

    if (count.rows[0]!.total >= DEMO_MAX_CHECKLIST_ITEMS_PER_APPLICATION) {
      throw new ForbiddenError(
        `La cuenta demo alcanzó el máximo de ${DEMO_MAX_CHECKLIST_ITEMS_PER_APPLICATION} pasos por postulación`,
      );
    }
  }

  let orden = input.orden;

  if (orden === undefined) {
    const next = await pool.query<{ siguiente: number }>(
      'SELECT COALESCE(MAX(orden), -1) + 1 AS siguiente FROM application_checklist_items WHERE application_id = $1',
      [applicationId],
    );

    orden = next.rows[0]!.siguiente;
  }

  const result = await pool.query<ChecklistItem>(
    `INSERT INTO application_checklist_items (application_id, texto, orden)
     VALUES ($1, $2, $3)
     RETURNING ${COLUMNS}`,
    [applicationId, input.texto, orden],
  );

  return result.rows[0]!;
}

/**
 * Actualiza texto, marca y/o posición de un paso (al menos un campo).
 *
 * El `UPDATE ... WHERE EXISTS` comprueba el ownership en la misma consulta:
 * si el paso no existe o es ajeno, responde 404 sin filtrar el motivo.
 */
export async function updateChecklistItem(
  userId: string,
  applicationId: string,
  itemId: string,
  input: UpdateChecklistItemInput,
): Promise<ChecklistItem> {
  const params: unknown[] = [itemId, applicationId];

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

  const result = await pool.query<ChecklistItem>(
    `UPDATE application_checklist_items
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

  const item = result.rows[0];

  if (!item) {
    throw new NotFoundError('Paso no encontrado');
  }

  return item;
}

/** Borra un paso de una postulación del usuario (404 si no era suyo). */
export async function deleteChecklistItem(
  userId: string,
  applicationId: string,
  itemId: string,
): Promise<void> {
  const result = await pool.query(
    `DELETE FROM application_checklist_items
     WHERE id = $1
       AND application_id = $2
       AND EXISTS (
         SELECT 1 FROM applications
         WHERE id = $2 AND user_id = $3
       )`,
    [itemId, applicationId, userId],
  );

  if (result.rowCount === 0) {
    throw new NotFoundError('Paso no encontrado');
  }
}
