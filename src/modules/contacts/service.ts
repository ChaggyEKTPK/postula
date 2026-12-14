import { pool } from '../../db/pool.js';
import {
  DEMO_MAX_CONTACTS_PER_APPLICATION,
} from '../../lib/demo.js';
import { isDemoUser } from '../../db/demo.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { ensureApplicationOwned } from '../../db/ownership.js';
import { decodeCursor, encodeCursor } from '../../lib/pagination.js';
import type { PaginationQuery } from '../../lib/pagination.js';
import { buildUpdateSet } from '../../lib/sql.js';
import type {
  CreateContactInput,
  UpdateContactInput,
} from './schemas.js';

/**
 * Lógica de negocio de contactos.
 *
 * Ownership en dos niveles: el contacto pertenece a una postulación y la
 * postulación al usuario. Cualquier combinación que no cumpla responde 404,
 * igual que un recurso inexistente, para no revelar datos de otros usuarios.
 */

const COLUMNS = `id, application_id, nombre, rol, email, linkedin, notas,
  created_at, updated_at`;

/** Columnas editables por `PATCH .../contacts/:contactId` (allowlist del SQL). */
const UPDATE_COLUMNS = ['nombre', 'rol', 'email', 'linkedin', 'notas'] as const;

export type Contact = {
  id: string;
  application_id: string;
  nombre: string;
  rol: string | null;
  email: string | null;
  linkedin: string | null;
  notas: string | null;
  created_at: Date;
  updated_at: Date;
};

export type ListContactsResult = {
  contacts: Contact[];
  nextCursor: string | null;
};

/**
 * Lista los contactos de una postulación del usuario, del más antiguo al más nuevo.
 *
 * Paginación keyset con cursor opaco (`limit`/`cursor`): se pide una fila
 * de más para saber si hay página siguiente y `nextCursor` es `null` en la
 * última. Primero se verifica el ownership de la postulación (404 si es
 * ajena), aunque la lista fuera a salir vacía.
 */
export async function listContacts(
  userId: string,
  applicationId: string,
  query: PaginationQuery,
): Promise<ListContactsResult> {
  await ensureApplicationOwned(userId, applicationId);

  const params: unknown[] = [applicationId];
  let cursorCondition = '';

  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);

    params.push(cursor.value);
    const createdAt = `$${params.length}`;
    params.push(cursor.id);
    const id = `$${params.length}`;

    cursorCondition = `AND (date_trunc('milliseconds', created_at), id) > (${createdAt}::timestamptz, ${id}::uuid)`;
  }

  // Una fila de más para saber si existe página siguiente.
  params.push(query.limit + 1);
  const limit = `$${params.length}`;

  const result = await pool.query<Contact>(
    `SELECT ${COLUMNS}
     FROM contacts
     WHERE application_id = $1 ${cursorCondition}
     ORDER BY date_trunc('milliseconds', created_at) ASC, id ASC
     LIMIT ${limit}`,
    params,
  );

  const hasMore = result.rows.length > query.limit;
  const contacts = hasMore ? result.rows.slice(0, query.limit) : result.rows;
  const last = contacts.at(-1);

  return {
    contacts,
    nextCursor:
      hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  };
}

/**
 * Crea un contacto.
 *
 * El `INSERT ... SELECT ... WHERE EXISTS` hace la comprobación de ownership y
 * la inserción en una sola consulta: si la postulación no es del usuario, no
 * inserta nada.
 */
export async function createContact(
  userId: string,
  applicationId: string,
  input: CreateContactInput,
): Promise<Contact> {
  // Tope demo por postulación. Solo en cuentas demo se separa la
  // comprobación de ownership del INSERT para poder contar antes de crear;
  // si la postulación es ajena, `ensureApplicationOwned` responde 404 igual
  // que el INSERT combinado de abajo.
  if (await isDemoUser(userId)) {
    await ensureApplicationOwned(userId, applicationId);

    const count = await pool.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM contacts WHERE application_id = $1',
      [applicationId],
    );

    if (count.rows[0]!.total >= DEMO_MAX_CONTACTS_PER_APPLICATION) {
      throw new ForbiddenError(
        `La cuenta demo alcanzó el máximo de ${DEMO_MAX_CONTACTS_PER_APPLICATION} contactos por postulación`,
      );
    }
  }

  const result = await pool.query<Contact>(
    `INSERT INTO contacts (application_id, nombre, rol, email, linkedin, notas)
     SELECT $1, $2, $3, $4, $5, $6
     WHERE EXISTS (
       SELECT 1 FROM applications WHERE id = $1 AND user_id = $7
     )
     RETURNING ${COLUMNS}`,
    [
      applicationId,
      input.nombre,
      input.rol ?? null,
      input.email ?? null,
      input.linkedin ?? null,
      input.notas ?? null,
      userId,
    ],
  );

  const contact = result.rows[0];

  if (!contact) {
    throw new NotFoundError('Postulación no encontrada');
  }

  return contact;
}

/**
 * Actualiza los campos editables enviados de un contacto (al menos uno).
 *
 * El `UPDATE ... WHERE EXISTS` comprueba el ownership de la postulación en
 * la misma consulta: si el contacto no existe o es ajeno, no actualiza
 * nada y responde 404 sin filtrar el motivo.
 */
export async function updateContact(
  userId: string,
  applicationId: string,
  contactId: string,
  input: UpdateContactInput,
): Promise<Contact> {
  const params: unknown[] = [contactId, applicationId];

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

  const result = await pool.query<Contact>(
    `UPDATE contacts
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

  const contact = result.rows[0];

  if (!contact) {
    throw new NotFoundError('Contacto no encontrado');
  }

  return contact;
}

/**
 * Borra un contacto de una postulación del usuario.
 *
 * El ownership se comprueba en el mismo `DELETE` con `WHERE EXISTS`; si no
 * borró ninguna fila (no existe o es ajeno), lanza 404 sin filtrar el motivo.
 */
export async function deleteContact(
  userId: string,
  applicationId: string,
  contactId: string,
): Promise<void> {
  const result = await pool.query(
    `DELETE FROM contacts
     WHERE id = $1
       AND application_id = $2
       AND EXISTS (
         SELECT 1 FROM applications
         WHERE id = $2 AND user_id = $3
       )`,
    [contactId, applicationId, userId],
  );

  if (result.rowCount === 0) {
    throw new NotFoundError('Contacto no encontrado');
  }
}
