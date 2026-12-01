import type { RequestHandler } from 'express';
import { UnauthorizedError } from '../lib/errors.js';
import { verifyToken } from '../lib/jwt.js';

export const requireAuth: RequestHandler = (req, _res, next) => {
  const authHeader = req.header('authorization') ?? '';
  // Acepta Bearer sin importar mayúsculas/minúsculas.
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const token = match?.[1]?.trim();

  if (!token) {
    throw new UnauthorizedError('Token no proporcionado');
  }

  let userId: string;

  try {
    userId = verifyToken(token).sub;
  } catch {
    throw new UnauthorizedError('Token inválido o expirado');
  }

  req.user = { id: userId };
  next();
};
