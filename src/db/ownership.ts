import { pool } from './pool.js';
import { NotFoundError } from '../lib/errors.js';

/**
 * Comprueba que una postulación existe y pertenece al usuario.
 *
 * Vive en `src/db/` y no en `src/lib/` a propósito: necesita el pool, y
 * que `lib` importara `db` cerraba un ciclo de paquetes (`db/pool` ya
 * importa `lib/logger`). Junto al pool, el grafo queda en una dirección.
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
