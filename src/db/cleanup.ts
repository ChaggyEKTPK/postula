import { pool } from './pool.js';
import { assertDemoCleanupTarget } from './safety.js';

/**
 * Retención de cuentas temporales de la demo pública.
 *
 * Convención: las cuentas efímeras usan el dominio `@demo.postula.local`. El
 * usuario del seed (`demo@postula.local`) no coincide y nunca se borra.
 */

/** Dominio reservado a las cuentas efímeras de la demo pública. */
export const DEMO_EMAIL_DOMAIN = '@demo.postula.local';
/** Antigüedad mínima (días) para que la limpieza borre una cuenta demo. */
export const DEMO_RETENTION_DAYS = 7;

export type CleanupOptions = {
  /** Días de retención; por defecto 7. */
  days?: number;
  /** Si es `true`, solo lista lo que borraría. */
  dryRun?: boolean;
};

export type CleanupResult = {
  days: number;
  dryRun: boolean;
  emails: string[];
};

/**
 * Borra las cuentas demo más antiguas que la retención.
 *
 * El borrado en cascada de las claves foráneas elimina postulaciones,
 * contactos, entrevistas y eventos. Se ejecuta como un solo `DELETE`.
 */
export async function cleanupDemoUsers(
  options: CleanupOptions = {},
): Promise<CleanupResult> {
  const days = options.days ?? DEMO_RETENTION_DAYS;

  if (!Number.isInteger(days) || days < 1) {
    throw new Error('Los días de retención deben ser un entero mayor o igual a 1');
  }

  assertDemoCleanupTarget('La limpieza de cuentas demo');

  const pattern = `%${DEMO_EMAIL_DOMAIN}`;

  if (options.dryRun) {
    const result = await pool.query<{ email: string }>(
      `SELECT email
       FROM users
       WHERE email LIKE $2
         AND created_at < now() - make_interval(days => $1)`,
      [days, pattern],
    );

    return { days, dryRun: true, emails: result.rows.map((row) => row.email) };
  }

  const result = await pool.query<{ email: string }>(
    `DELETE FROM users
     WHERE email LIKE $2
       AND created_at < now() - make_interval(days => $1)
     RETURNING email`,
    [days, pattern],
  );

  return {
    days,
    dryRun: false,
    emails: result.rows.map((row) => row.email),
  };
}
