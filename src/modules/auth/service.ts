import { pool } from '../../db/pool.js';
import { ConflictError, UnauthorizedError } from '../../lib/errors.js';
import { signToken } from '../../lib/jwt.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import type { LoginInput, RegisterInput } from './schemas.js';

export type PublicUser = {
  id: string;
  email: string;
  nombre: string;
  created_at: Date;
};

type UserWithPassword = PublicUser & {
  password_hash: string;
};

// Hash válido para comparar cuando el correo no existe y evitar enumeración por tiempo.
const DUMMY_PASSWORD_HASH =
  '$2b$12$IU5uaToSB7GkFXiKXyV26uA.UCQQV4PJzlTQx5hkER7ckaONvIA1i';

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}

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
