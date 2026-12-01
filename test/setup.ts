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
