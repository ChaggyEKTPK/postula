import { pool } from '../../db/pool.js';
import { BadRequestError, NotFoundError } from '../../lib/errors.js';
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

/** Comprueba que la postulación existe y es del usuario. */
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

/** Lista los contactos de una postulación del usuario, del más antiguo al más nuevo. */
export async function listContacts(
  userId: string,
  applicationId: string,
): Promise<Contact[]> {
  await ensureApplicationOwned(userId, applicationId);

  const result = await pool.query<Contact>(
    `SELECT ${COLUMNS}
     FROM contacts
     WHERE application_id = $1
     ORDER BY created_at ASC, id ASC`,
    [applicationId],
  );

  return result.rows;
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

/** Actualiza campos editables; el ownership se comprueba en el mismo `UPDATE`. */
export async function updateContact(
  userId: string,
  applicationId: string,
  contactId: string,
  input: UpdateContactInput,
): Promise<Contact> {
  const fields: string[] = [];
  const params: unknown[] = [contactId, applicationId];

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

  const result = await pool.query<Contact>(
    `UPDATE contacts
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

  const contact = result.rows[0];

  if (!contact) {
    throw new NotFoundError('Contacto no encontrado');
  }

  return contact;
}

/** Borra el contacto del usuario. */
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
