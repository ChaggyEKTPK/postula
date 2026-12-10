import { existsSync } from 'node:fs';

/**
 * Configuración previa a los tests.
 *
 * `src/config/env.ts` valida y sale del proceso si faltan variables. Vitest no
 * carga `.env` por su cuenta, así que aquí se carga el archivo local (si
 * existe) y se dejan valores por defecto para CI o para un clon sin `.env`.
 *
 * `NODE_ENV=test` evita las comprobaciones exclusivas de producción.
 */
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ||= 'test-only-secret-postula-0123456789abcdef';
process.env.DATABASE_URL ||=
  'postgres://postula:postula@localhost:5432/postula';

/**
 * Guarda contra bases de datos remotas.
 *
 * Los tests crean y borran usuarios reales. Si el `.env` local apunta a Neon o
 * a cualquier host que no sea la máquina, una ejecución de `npm test` borraría
 * datos de producción. Se aborta salvo que se permita explícitamente para un
 * CI con base efímera.
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

let databaseHost: string;

try {
  databaseHost = new URL(process.env.DATABASE_URL).hostname;
} catch {
  throw new Error('DATABASE_URL de tests no es una URL válida');
}

if (!LOCAL_HOSTS.has(databaseHost) && process.env.ALLOW_REMOTE_TEST_DB !== '1') {
  throw new Error(
    `Los tests solo pueden usar una base local (host actual: ${databaseHost}). ` +
      'Define ALLOW_REMOTE_TEST_DB=1 únicamente si es una base de CI desechable.',
  );
}
