import pino from 'pino';
import { env } from '../config/env.js';

/**
 * Logger central de la aplicación.
 *
 * Se emite JSON a stdout porque es lo que Render captura y permite filtrar por
 * `level`, `reqId` o `statusCode` sin parsear texto libre. En tests queda
 * `silent` para no ensuciar la salida de Vitest.
 *
 * `redact` elimina credenciales antes de serializar. Los cuerpos de petición no
 * se registran: podrían contener contraseñas.
 */
export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  base: { service: 'postula' },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
    ],
    censor: '[REDACTED]',
  },
});
