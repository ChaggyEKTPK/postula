import type { Request, RequestHandler } from 'express';
import { UnauthorizedError } from '../lib/errors.js';
import { verifyToken } from '../lib/jwt.js';

/**
 * Devuelve el id del usuario autenticado.
 *
 * Centraliza la comprobación de `req.user` para que las rutas no repitan el
 * `?` ni el `!`. Si se llama en una ruta sin `requireAuth`, responde 401 en vez
 * de romper con un `undefined`.
 */
export function getAuthenticatedUserId(req: Request): string {
  const userId = req.user?.id;

  if (!userId) {
    throw new UnauthorizedError('Token no proporcionado');
  }

  return userId;
}

/**
 * Middleware de autenticación.
 *
 * Espera `Authorization: Bearer <token>`, valida el JWT y deja el id del
 * usuario en `req.user`. Si algo falla responde 401 antes de llegar a la ruta.
 *
 * Se usa en todas las rutas protegidas. Cuando una ruta necesite el usuario,
 * ya puede asumir que `req.user` existe... salvo que alguien olvide montar este
 * middleware, por eso las rutas comprueban el valor igualmente.
 */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const authHeader = req.header('authorization') ?? '';

  // Acepta "Bearer" sin importar mayúsculas/minúsculas y tolera espacios.
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const token = match?.[1]?.trim();

  if (!token) {
    throw new UnauthorizedError('Token no proporcionado');
  }

  let userId: string;

  try {
    userId = verifyToken(token).sub;
  } catch {
    // No se distingue entre token malformado y expirado: al cliente no le sirve
    // esa diferencia y evita dar pistas.
    throw new UnauthorizedError('Token inválido o expirado');
  }

  req.user = { id: userId };
  next();
};
