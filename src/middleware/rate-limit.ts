import type { RequestHandler } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

/**
 * Límite de escrituras por usuario.
 *
 * Los límites por IP de `/auth` no protegen a un usuario autenticado que ya
 * tiene token: podría crear postulaciones o contactos en bucle desde varias
 * IPs. La clave es el id del usuario, así que el middleware debe montarse
 * después de `requireAuth`.
 *
 * Se expone la fábrica para poder probar el límite con un número pequeño sin
 * generar cientos de peticiones.
 */
export function createWriteLimiter(limit = 200): RequestHandler {
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? ''),
    message: {
      error: 'Demasiadas escrituras. Intenta de nuevo más tarde.',
    },
  });

  // Solo cuentan los métodos que modifican datos; las lecturas no se limitan
  // aquí para no romper listados o el polling del frontend.
  return (req, res, next) => {
    if (
      req.method === 'GET' ||
      req.method === 'HEAD' ||
      req.method === 'OPTIONS'
    ) {
      next();
      return;
    }

    limiter(req, res, next);
  };
}

/** Instancia compartida que usa la aplicación. */
export const limitWrites = createWriteLimiter();
