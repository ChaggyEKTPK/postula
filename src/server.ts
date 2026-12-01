import { app } from './app.js';
import { env } from './config/env.js';
import { pool } from './db/pool.js';

const server = app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`Postula escuchando en http://localhost:${env.PORT}`);
});

let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  console.log(`Recibido ${signal}. Cerrando servidor...`);

  const forceExit = setTimeout(() => {
    console.error('Cierre forzado: el servidor no respondió a tiempo.');
    process.exit(1);
  }, 10_000);

  forceExit.unref();

  server.close(async () => {
    try {
      await pool.end();
      console.log('Conexiones a PostgreSQL cerradas.');
      clearTimeout(forceExit);
      process.exit(0);
    } catch (error) {
      console.error('Error al cerrar el pool de PostgreSQL:', error);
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
