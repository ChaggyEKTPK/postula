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
  let tokenVersion: number | undefined;

  try {
    const payload = verifyToken(token);
    userId = payload.sub;
    // Versión de token con la que se emitió: si la contraseña cambió
    // después, la versión guardada ya será mayor y se rechaza abajo.
    tokenVersion = payload.tv;
  } catch {
    // No se distingue entre token malformado y expirado: al cliente no le sirve
    // esa diferencia y evita dar pistas.
    throw new UnauthorizedError('Token inválido o expirado');
  }

  const user = await pool.query<{ email: string; token_version: number }>(
    'SELECT email, token_version FROM users WHERE id = $1',
    [userId],
  );

  const existing = user.rows[0];

  if (existing && tokenVersion !== existing.token_version) {
    // El token es anterior al último cambio de contraseña (o no trae
    // versión, por ser previo a la migración 010): la sesión ya no
    // representa la contraseña vigente, así que se descarta igual que
    // una expirada. Ojo: `undefined !== 0` también entra aquí a propósito.
    throw new UnauthorizedError('Token inválido o expirado');
  }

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
