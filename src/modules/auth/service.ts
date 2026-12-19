import { pool } from '../../db/pool.js';
import { isDemoEmail } from '../../lib/demo.js';
import { ConflictError, ForbiddenError, UnauthorizedError } from '../../lib/errors.js';
import { signToken } from '../../lib/jwt.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import type {
  ChangePasswordInput,
  DeleteMeInput,
  LoginInput,
  RegisterInput,
} from './schemas.js';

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

/** Uso interno: añade el hash y la versión de token solo para el login. */
type UserWithPassword = PublicUser & {
  password_hash: string;
  token_version: number;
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
    `SELECT id, email, nombre, password_hash, token_version, created_at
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
    // El token nace con la versión vigente: quedará invalidado cuando un
    // cambio de contraseña la incremente (ver `changePassword`).
    token: signToken(user.id, user.token_version),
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
 * Además del JWT se exige la contraseña actual: un token robado permite
 * leer los datos, pero no debe bastar para destruir la cuenta. Las cuentas
 * demo responden 403 (también lo comprueba la ruta; se repite aquí para
 * que ningún llamador futuro se salte el bloqueo). Si la cuenta ya no
 * existe, se responde 401 para que el cliente descarte la sesión.
 */
export async function deleteUser(id: string, input: DeleteMeInput): Promise<void> {
  const existing = await pool.query<{ email: string; password_hash: string }>(
    'SELECT email, password_hash FROM users WHERE id = $1',
    [id],
  );

  const user = existing.rows[0];

  if (!user) {
    throw new UnauthorizedError('Sesión inválida');
  }

  if (isDemoEmail(user.email)) {
    throw new ForbiddenError('Las cuentas demo no pueden eliminarse por la API');
  }

  const matches = await verifyPassword(input.password, user.password_hash);

  if (!matches) {
    throw new UnauthorizedError('Contraseña incorrecta');
  }

  const result = await pool.query('DELETE FROM users WHERE id = $1', [id]);

  if (result.rowCount === 0) {
    throw new UnauthorizedError('Sesión inválida');
  }
}

/**
 * Cambia la contraseña de la cuenta autenticada, previa verificación de la
 * actual.
 *
 * Las cuentas demo no pueden cambiarla por API (403), igual que no pueden
 * eliminarse: la contraseña de la cuenta compartida la rota el dueño al
 * recrearla con `db:demo-interview`, y un visitante no debe dejársela
 * cambiada a mitad de entrevista. La comprobación va en el servicio (no
 * solo en la ruta) para que ningún llamador futuro se la salte.
 *
 * Al guardar la nueva contraseña también se incrementa `token_version`:
 * los JWT ya emitidos llevan la versión anterior en su claim `tv` y
 * `requireAuth` los rechazará (401) desde este momento, así que un token
 * robado deja de servir en cuanto la víctima rota su contraseña.
 */
export async function changePassword(
  id: string,
  input: ChangePasswordInput,
): Promise<void> {
  const result = await pool.query<{ email: string; password_hash: string }>(
    'SELECT email, password_hash FROM users WHERE id = $1',
    [id],
  );

  const user = result.rows[0];

  if (!user) {
    throw new UnauthorizedError('Sesión inválida');
  }

  if (isDemoEmail(user.email)) {
    throw new ForbiddenError(
      'Las cuentas demo no pueden cambiar la contraseña por la API',
    );
  }

  const matches = await verifyPassword(input.password_actual, user.password_hash);

  if (!matches) {
    throw new UnauthorizedError('Contraseña actual incorrecta');
  }

  const passwordHash = await hashPassword(input.password_nueva);

  // El incremento de versión va en el mismo UPDATE que el hash: ambos
  // cambios son atómicos, sin ventana en la que la contraseña nueva
  // conviva con tokens de la anterior.
  await pool.query(
    'UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2',
    [passwordHash, id],
  );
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
