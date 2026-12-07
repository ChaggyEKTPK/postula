import { app } from './app.js';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';

/**
 * Punto de entrada del proceso.
 *
 * Solo se encarga de abrir el puerto y de cerrar ordenadamente. Toda la
 * configuración de Express vive en `app.ts`.
 */

const server = app.listen(env.PORT, '0.0.0.0', () => {
  logger.info({ port: env.PORT }, 'Postula escuchando');
});

let isShuttingDown = false;

/**
 * Cierre ordenado.
 *
 * Render envía SIGTERM al reiniciar o desplegar. Si el proceso muere de golpe,
 * las peticiones en curso se cortan y el pool deja conexiones abiertas en
 * PostgreSQL/Neon. Aquí se deja de aceptar tráfico, se espera a que terminen
 * las peticiones activas y se cierra el pool.
 */
async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  logger.info({ signal }, 'Cerrando servidor');

  // Red de seguridad: si alguna conexión no se cierra, no colgamos el deploy.
  const forceExit = setTimeout(() => {
    logger.error('Cierre forzado: el servidor no respondió a tiempo');
    process.exit(1);
  }, 10_000);

  // `unref` evita que este timer mantenga vivo el proceso por sí solo.
  forceExit.unref();

  server.close(async () => {
    try {
      await pool.end();
      logger.info('Conexiones a PostgreSQL cerradas');
      clearTimeout(forceExit);
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, 'Error al cerrar el pool de PostgreSQL');
      clearTimeout(forceExit);
      process.exit(1);
    }
  });
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
