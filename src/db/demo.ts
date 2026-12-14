import { pool } from './pool.js';
import { isDemoEmail } from '../lib/demo.js';

/**
 * Consulta si una cuenta es demo, contra la base.
 *
 * Vive en `src/db/` y no en `src/lib/demo.ts` por la misma razón que
 * `ownership.ts`: este helper necesita el pool, y que `lib` importara `db`
 * cerraba un ciclo de paquetes (`db/pool` importa `lib/logger`). Las
 * constantes y `isDemoEmail` (puros) se quedan en `lib/demo.ts`.
 */

/**
 * `true` si la cuenta del id usa el dominio demo.
 *
 * Los servicios reciben solo el `userId`, así que esta consulta resuelve
 * si aplican los topes demo antes de crear filas. Es un `SELECT` por PK y
 * solo se ejecuta en operaciones de creación.
 */
export async function isDemoUser(userId: string): Promise<boolean> {
  const result = await pool.query<{ email: string }>(
    'SELECT email FROM users WHERE id = $1',
    [userId],
  );

  return isDemoEmail(result.rows[0]?.email);
}
