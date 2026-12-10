import { cleanupDemoUsers } from './cleanup.js';
import { pool } from './pool.js';

/**
 * CLI de limpieza de cuentas demo.
 *
 * Uso:
 *   npm run db:cleanup              # borra cuentas con más de 7 días
 *   npm run db:cleanup -- --dry-run
 *   npm run db:cleanup -- --days=30
 */
async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const daysArg = process.argv.find((arg) => arg.startsWith('--days='));
  const days = daysArg ? Number(daysArg.split('=')[1]) : undefined;

  const result = await cleanupDemoUsers({ days, dryRun });

  if (result.dryRun) {
    console.log(
      `Se borrarían ${result.emails.length} cuentas demo con más de ${result.days} días.`,
    );
  } else {
    console.log(
      `Cuentas demo eliminadas (más de ${result.days} días): ${result.emails.length}.`,
    );
  }

  for (const email of result.emails) {
    console.log(`  ${email}`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(
      'No se pudo limpiar las cuentas demo:',
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
