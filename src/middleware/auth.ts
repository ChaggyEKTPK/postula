import type { Request, RequestHandler } from 'express';
import { pool } from '../db/pool.js';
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
 * Además del JWT, comprueba que la cuenta siga existiendo. Un token de una
 * cuenta borrada seguiría siendo criptográficamente válido hasta expirar, y sin
 * esta consulta las rutas devolverían listas vacías o fallarían con un 500 por
 * clave foránea. La consulta es un `SELECT email` por índice primario; el
 * correo queda en `req.user` para aplicar las reglas de cuentas demo.
 *
 * Se usa en todas las rutas protegidas. Cuando una ruta necesite el usuario,
 * ya puede asumir que `req.user` existe... salvo que alguien olvide montar este
 * middleware, por eso las rutas comprueban el valor igualmente.
 */
export const requireAuth: RequestHandler = async (req, _res, next) => {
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

  const user = await pool.query<{ email: string }>(
    'SELECT email FROM users WHERE id = $1',
    [userId],
  );

  const existing = user.rows[0];

  if (!existing) {
    // Igual que en `getUserById`: para el cliente es una sesión que debe
    // descartar, no un recurso inexistente.
    throw new UnauthorizedError('Sesión inválida');
  }

  // El email viaja en `req.user` para que los limitadores y rutas apliquen
  // las reglas de cuentas demo sin otra consulta.
  req.user = { id: userId, email: existing.email };
  next();
};
