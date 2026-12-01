import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

/** Vigencia del token: 7 días. */
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;

/** Contenido que ponemos dentro del JWT. `sub` es el id del usuario. */
export type AuthTokenPayload = {
  sub: string;
};

/**
 * Firma un token para el usuario.
 *
 * `algorithm: 'HS256'` fija el algoritmo al firmar. Ver `verifyToken` para la
 * razón de fijarlo también al verificar.
 */
export function signToken(userId: string): string {
  return jwt.sign({ sub: userId }, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: TOKEN_TTL_SECONDS,
  });
}

/**
 * Verifica el token y devuelve su payload.
 *
 * `algorithms: ['HS256']` es obligatorio: sin esta lista, la librería acepta el
 * algoritmo que declare el token y se abre la puerta al ataque "alg: none" o a
 * confundir algoritmos. Lanza si el token es inválido, expiró o no trae `sub`.
 */
export function verifyToken(token: string): AuthTokenPayload {
  const payload = jwt.verify(token, env.JWT_SECRET, {
    algorithms: ['HS256'],
  });

  if (typeof payload === 'string' || typeof payload.sub !== 'string') {
    throw new Error('Token inválido');
  }

  return { sub: payload.sub };
}
