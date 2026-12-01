import { compare, hash } from 'bcryptjs';

/**
 * Coste de bcrypt. Cada incremento duplica el trabajo.
 *
 * 12 es un equilibrio razonable (unos cientos de ms en local). Subirlo encarece
 * la fuerza bruta, pero también cada login en el plan gratuito de Render.
 */
const SALT_ROUNDS = 12;

/**
 * Genera el hash que se guarda en `users.password_hash`.
 *
 * bcryptjs es JavaScript puro: parte el cálculo en bloques con `setImmediate`,
 * así que no bloquea el event loop por completo, pero sí consume CPU.
 */
export async function hashPassword(password: string): Promise<string> {
  return hash(password, SALT_ROUNDS);
}

/**
 * Compara una contraseña en claro con un hash almacenado.
 *
 * `compare` deriva el hash con el mismo salt que trae el hash guardado, por eso
 * no hace falta guardar el salt aparte.
 */
export async function verifyPassword(
  password: string,
  passwordHash: string,
): Promise<boolean> {
  return compare(password, passwordHash);
}
