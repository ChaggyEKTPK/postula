import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

/** Vigencia del token: 7 días. */
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;

/**
 * Contenido que ponemos dentro del JWT. `sub` es el id del usuario.
 *
 * `tv` es la versión de token del usuario al emitirlo (ver
 * `users.token_version`): si cambia —porque la contraseña cambió—, el
 * token deja de ser válido aunque su firma sea correcta. Puede venir
 * ausente en tokens emitidos antes de la migración 010; esos se tratan
 * como inválidos en `requireAuth`.
 */
export type AuthTokenPayload = {
  sub: string;
  tv?: number;
};

/**
 * Forma de un UUID.
 *
 * El `sub` lo genera PostgreSQL (`gen_random_uuid()`), así que cualquier otro
 * valor es un token fabricado o corrupto. Se rechaza en la verificación para no
 * llegar a consultar la base con un id que nunca podrá existir.
 */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Firma un token para el usuario.
 *
 * `algorithm: 'HS256'` fija el algoritmo al firmar. Ver `verifyToken` para la
 * razón de fijarlo también al verificar.
 */
export function signToken(userId: string, tokenVersion: number): string {
  return jwt.sign({ sub: userId, tv: tokenVersion }, env.JWT_SECRET, {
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

  if (
    typeof payload === 'string' ||
    typeof payload.sub !== 'string' ||
    !UUID_PATTERN.test(payload.sub)
  ) {
    throw new Error('Token inválido');
  }

  // `tv` solo se acepta si es un entero no negativo; cualquier otra cosa
  // se trata como ausente y será `requireAuth` quien rechace el token al
  // compararlo con la versión vigente en la base.
  const tv =
    typeof payload.tv === 'number' &&
    Number.isInteger(payload.tv) &&
    payload.tv >= 0
      ? payload.tv
      : undefined;

  return { sub: payload.sub, tv };
}
