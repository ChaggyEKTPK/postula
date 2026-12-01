import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import { env } from '../config/env.js';

/**
 * Runner de migraciones.
 *
 * Por qué existe: aplicar los `.sql` a mano no deja rastro de qué se ejecutó,
 * permite ejecutar dos veces el mismo archivo y no detecta si alguien editó una
 * migración ya aplicada. Este script resuelve las tres cosas con una tabla de
 * control y un checksum por archivo.
 *
 * Uso:
 *   npm run db:migrate              # aplica las migraciones pendientes
 *   npm run db:migrate -- --status  # muestra aplicadas y pendientes
 *   npm run db:migrate -- --baseline
 *     # marca todas como aplicadas SIN ejecutarlas; solo para una base que ya
 *     # tiene el esquema (por ejemplo, si aplicaste 001 y 002 a mano).
 *
 * En Neon se debe usar la conexión directa (sin `-pooler`). El script lo
 * comprueba y aborta para evitar ejecutar DDL a través del pooler.
 */

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'src/db/migrations');
const LOCK_NAME = 'postula_migrations';

type MigrationFile = {
  name: string;
  sql: string;
  checksum: string;
};

type AppliedRow = {
  name: string;
  checksum: string;
  applied_at: Date;
};

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/** Lee los `.sql` ordenados por nombre: 001_..., 002_... */
async function loadMigrations(): Promise<MigrationFile[]> {
  const entries = await readdir(MIGRATIONS_DIR);
  const names = entries.filter((name) => name.endsWith('.sql')).sort();

  return Promise.all(
    names.map(async (name) => {
      const sql = await readFile(path.join(MIGRATIONS_DIR, name), 'utf8');
      return { name, sql, checksum: sha256(sql) };
    }),
  );
}

async function ensureControlTable(client: Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name        text PRIMARY KEY,
      checksum    text NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function fetchApplied(client: Client): Promise<Map<string, AppliedRow>> {
  const result = await client.query<AppliedRow>(
    'SELECT name, checksum, applied_at FROM schema_migrations ORDER BY name',
  );

  return new Map(result.rows.map((row) => [row.name, row]));
}

async function printStatus(
  migrations: MigrationFile[],
  applied: Map<string, AppliedRow>,
): Promise<void> {
  for (const migration of migrations) {
    const row = applied.get(migration.name);

    if (!row) {
      console.log(`pendiente  ${migration.name}`);
      continue;
    }

    const edited = row.checksum !== migration.checksum;
    console.log(
      `aplicada   ${migration.name}  (${row.applied_at.toISOString()})${
        edited ? '  ⚠ el archivo cambió después de aplicarse' : ''
      }`,
    );
  }
}

async function baseline(
  client: Client,
  migrations: MigrationFile[],
): Promise<void> {
  for (const migration of migrations) {
    await client.query(
      `INSERT INTO schema_migrations (name, checksum)
       VALUES ($1, $2)
       ON CONFLICT (name) DO NOTHING`,
      [migration.name, migration.checksum],
    );
    console.log(`marcada como aplicada  ${migration.name}`);
  }
}

async function applyPending(
  client: Client,
  migrations: MigrationFile[],
  applied: Map<string, AppliedRow>,
): Promise<number> {
  let appliedCount = 0;

  for (const migration of migrations) {
    const previous = applied.get(migration.name);

    if (previous) {
      if (previous.checksum !== migration.checksum) {
        throw new Error(
          `La migración ${migration.name} cambió después de aplicarse. ` +
            'No edites migraciones ya aplicadas: crea una nueva.',
        );
      }

      continue;
    }

    // Cada archivo se ejecuta en su propia transacción: si falla, no queda a
    // medias ni se registra en schema_migrations.
    await client.query('BEGIN');
    try {
      await client.query(migration.sql);
      await client.query(
        'INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)',
        [migration.name, migration.checksum],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }

    appliedCount += 1;
    console.log(`aplicada   ${migration.name}`);
  }

  return appliedCount;
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));

  if (args.has('--help') || args.has('-h')) {
    console.log(
      'Uso: npm run db:migrate [-- --status | --baseline]',
    );
    return;
  }

  if (env.DATABASE_URL.includes('-pooler')) {
    throw new Error(
      'DATABASE_URL apunta al pooler de Neon. Las migraciones deben ejecutarse ' +
        'con la conexión directa (host sin "-pooler").',
    );
  }

  const migrations = await loadMigrations();

  if (migrations.length === 0) {
    console.log('No hay migraciones en src/db/migrations.');
    return;
  }

  // Un solo cliente: mantiene el advisory lock en la misma sesión y evita que
  // dos deploys ejecuten migraciones a la vez.
  const client = new Client({ connectionString: env.DATABASE_URL });
  await client.connect();

  try {
    await ensureControlTable(client);
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [LOCK_NAME]);

    const applied = await fetchApplied(client);

    if (args.has('--status')) {
      await printStatus(migrations, applied);
      return;
    }

    if (args.has('--baseline')) {
      await baseline(client, migrations);
      return;
    }

    const count = await applyPending(client, migrations, applied);
    console.log(
      count === 0
        ? 'Todo al día: no hay migraciones pendientes.'
        : `Listo: ${count} migración(es) aplicada(s).`,
    );
  } finally {
    await client
      .query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_NAME])
      .catch(() => undefined);
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    '\n❌ Error en migraciones:',
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
});
