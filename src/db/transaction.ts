import type { PoolClient } from 'pg';
import { pool } from './pool.js';

/**
 * Ejecuta una función dentro de una transacción y garantiza `release()`.
 *
 * `COMMIT` solo se envía si la función terminó bien; cualquier excepción hace
 * `ROLLBACK` antes de propagarse. El `catch` del rollback se ignora a propósito:
 * si la conexión ya está rota, el error original es el que importa.
 */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
