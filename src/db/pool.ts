import { Pool, types } from 'pg';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

/**
 * PostgreSQL devuelve las columnas `date` como objetos `Date` a medianoche,
 * lo que en JSON aparece como un timestamp con hora y zona. Para campos como
 * `applications.aplicado_en` queremos conservar `YYYY-MM-DD`, así que se
 * devuelve el texto tal cual.
 */
types.setTypeParser(1082, (value) => value);

/**
 * Pool único de conexiones a PostgreSQL.
 *
 * Se comparte en toda la app para no abrir una conexión por petición.
 * En producción `DATABASE_URL` apunta al pooler de Neon, que ya multiplexa;
 * por eso `max` se mantiene bajo.
 */
export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  // Máximo de conexiones simultáneas desde esta instancia de la API.
  max: 10,
  // Cierra conexiones ociosas para no gastar recursos del proveedor.
  idleTimeoutMillis: 30_000,
  // Si Neon está despertando (compute en cero), no esperamos indefinidamente.
  connectionTimeoutMillis: 5_000,
});

/**
 * Un error en una conexión ociosa no debe tumbar el proceso: se registra y el
 * pool descarta esa conexión.
 */
pool.on('error', (error) => {
  logger.error({ err: error }, 'Error inesperado en el pool de PostgreSQL');
});
