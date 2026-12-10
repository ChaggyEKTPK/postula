import { pool } from '../db/pool.js';
import { NotFoundError } from './errors.js';

/**
 * Comprueba que una postulación existe y pertenece al usuario.
 *
 * Los subrecursos (contactos y entrevistas) no guardan `user_id`: el dueño se
 * deduce a través de la postulación. Responder 404 tanto si no existe como si
 * es de otro usuario evita revelar que el id existe.
 */
export async function ensureApplicationOwned(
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
