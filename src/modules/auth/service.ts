import { pool } from '../../db/pool.js';
import { ConflictError, UnauthorizedError } from '../../lib/errors.js';
import { signToken } from '../../lib/jwt.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import type { LoginInput, RegisterInput } from './schemas.js';

/**
 * Capa de negocio de autenticación.
 *
 * Las rutas no tocan SQL ni bcrypt; solo llaman a estas funciones. El tipo
 * `PublicUser` es la frontera: lo que sale de aquí se puede devolver por HTTP.
 * `password_hash` solo existe en el tipo interno.
 */

/** Datos del usuario seguros para exponer en respuestas. */
export type PublicUser = {
  id: string;
  email: string;
  nombre: string;
  created_at: Date;
};

/** Uso interno: añade el hash solo para comparar en el login. */
type UserWithPassword = PublicUser & {
  password_hash: string;
};

/**
 * Hash válido de una contraseña que nadie usa.
 *
 * Cuando el correo no existe se compara igualmente contra este hash, de modo
 * que el login tarda lo mismo que con un correo real y no se puede deducir qué
 * cuentas están registradas midiendo tiempos.
 */
const DUMMY_PASSWORD_HASH =
  '$2b$12$IU5uaToSB7GkFXiKXyV26uA.UCQQV4PJzlTQx5hkER7ckaONvIA1i';

/**
 * Registra un usuario.
 *
 * 1. Normaliza el email (la BD también lo garantiza con un índice).
 * 2. Hashea la contraseña; nunca se guarda en claro.
 * 3. Inserta y devuelve solo las columnas públicas.
 *
 * El email duplicado se detecta con la restricción de la BD, no con un SELECT
 * previo: así dos registros simultáneos no pueden colarse entre la comprobación
 * y el INSERT.
 */
export async function registerUser(input: RegisterInput): Promise<PublicUser> {
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);

  try {
    const result = await pool.query<PublicUser>(
      `INSERT INTO users (email, password_hash, nombre)
       VALUES ($1, $2, $3)
       RETURNING id, email, nombre, created_at`,
      [email, passwordHash, input.nombre],
    );

    const user = result.rows[0];

    if (!user) {
      throw new Error('No se pudo crear el usuario');
    }

    return user;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError('El correo ya está registrado');
    }

    throw error;
  }
}

/**
 * Valida credenciales y emite un JWT.
 *
 * El mismo error para "correo inexistente" y "contraseña incorrecta" evita
 * revelar qué cuentas existen. El hash dummy mantiene además el tiempo similar.
 */
export async function loginUser(
  input: LoginInput,
): Promise<{ token: string; user: PublicUser }> {
  const email = input.email.trim().toLowerCase();
  const result = await pool.query<UserWithPassword>(
    `SELECT id, email, nombre, password_hash, created_at
     FROM users
     WHERE email = $1`,
    [email],
  );

  const user = result.rows[0];
  const passwordHash = user?.password_hash ?? DUMMY_PASSWORD_HASH;
  const passwordMatches = await verifyPassword(input.password, passwordHash);

  if (!user || !passwordMatches) {
    throw new UnauthorizedError('Credenciales inválidas');
  }

  return {
    token: signToken(user.id),
    user: {
      id: user.id,
      email: user.email,
      nombre: user.nombre,
      created_at: user.created_at,
    },
  };
}

/**
 * Elimina la cuenta y, en cascada, todo lo que cuelga de ella.
 *
 * Las claves foráneas de `applications`, `contacts`, `interviews` y
 * `application_events` usan `ON DELETE CASCADE`, así que un solo `DELETE`
 * limpia el usuario completo dentro de la transacción implícita de Postgres.
 *
 * No se pide la contraseña: el JWT ya identifica al dueño. Si la cuenta ya no
 * existe, se responde 401 para que el cliente descarte la sesión.
 */
export async function deleteUser(id: string): Promise<void> {
  const result = await pool.query('DELETE FROM users WHERE id = $1', [id]);

  if (result.rowCount === 0) {
    throw new UnauthorizedError('Sesión inválida');
  }
}

/**
 * Devuelve el perfil del usuario autenticado.
 *
 * Si el token es válido pero la cuenta ya no existe, responde 401 ("sesión
 * inválida") en vez de 404: para el cliente equivale a volver a iniciar sesión.
 */
export async function getUserById(id: string): Promise<PublicUser> {
  const result = await pool.query<PublicUser>(
    `SELECT id, email, nombre, created_at
     FROM users
     WHERE id = $1`,
    [id],
  );

  const user = result.rows[0];

  if (!user) {
    throw new UnauthorizedError('Sesión inválida');
  }

  return user;
}
