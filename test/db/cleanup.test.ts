import { afterAll, describe, expect, it } from 'vitest';
import { cleanupDemoUsers } from '../../src/db/cleanup.js';
import { pool } from '../../src/db/pool.js';

/**
 * Tests de la retención de cuentas demo.
 *
 * Los correos usan `test-cleanup-...@demo.postula.local` para que el propio
 * `cleanupDemoUsers` los encuentre y el `afterAll` los elimine.
 */

const PREFIJO = 'test-cleanup-';
const sufijo = Date.now();

const PASSWORD_HASH =
  '$2b$12$IU5uaToSB7GkFXiKXyV26uA.UCQQV4PJzlTQx5hkER7ckaONvIA1i';

async function crearUsuarioDemo(
  nombre: string,
  daysAgo: number,
): Promise<{ id: string; email: string }> {
  const email = `${PREFIJO}${nombre}-${sufijo}@demo.postula.local`;

  const result = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, nombre, created_at)
     VALUES ($1, $2, 'Test', now() - make_interval(days => $3))
     RETURNING id`,
    [email, PASSWORD_HASH, daysAgo],
  );

  return { id: result.rows[0]!.id, email };
}

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`${PREFIJO}%`]);
  await pool.end();
});

describe('cleanupDemoUsers', () => {
  it('en modo dry-run lista las cuentas viejas sin borrarlas', async () => {
    const vieja = await crearUsuarioDemo('dryrun', 30);

    const result = await cleanupDemoUsers({ days: 7, dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.emails).toContain(vieja.email);

    const sigue = await pool.query('SELECT 1 FROM users WHERE id = $1', [
      vieja.id,
    ]);

    expect(sigue.rowCount).toBe(1);
  });

  it('borra las cuentas viejas y conserva las recientes', async () => {
    const vieja = await crearUsuarioDemo('vieja', 30);
    const reciente = await crearUsuarioDemo('reciente', 1);

    const result = await cleanupDemoUsers({ days: 7 });

    expect(result.dryRun).toBe(false);
    expect(result.emails).toContain(vieja.email);
    expect(result.emails).not.toContain(reciente.email);

    const borrada = await pool.query('SELECT 1 FROM users WHERE id = $1', [
      vieja.id,
    ]);
    const conservada = await pool.query('SELECT 1 FROM users WHERE id = $1', [
      reciente.id,
    ]);

    expect(borrada.rowCount).toBe(0);
    expect(conservada.rowCount).toBe(1);
  });

  it('rechaza una retención inválida', async () => {
    await expect(cleanupDemoUsers({ days: 0 })).rejects.toThrow(
      'entero mayor o igual a 1',
    );
  });
});
