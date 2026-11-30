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

function isUniqueViolation(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === '23505'
    );
}

export async function registerUser(input: RegisterInput): Promise<PublicUser> {
    const passwordHash = await hashPassword(input.password);

    try {
        const result = await pool.query<PublicUser>(
            `INSERT INTO users (email, password_hash, nombre)
            VALUES ($1, $2, $3)
            RETURNING id, email, nombre, created_at`,
            [input.email, passwordHash, input.nombre],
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
    const result = await pool.query<UserWithPassword>(
        `SELECT id, email, nombre, password_hash, created_at
        FROM users
        WHERE email = $1`,
        [input.email],
    );

const user = result.rows[0];
if (!user) {
    throw new UnauthorizedError('Credenciales inválidas');
}

const passwordMatches = await verifyPassword(
    input.password,
    user.password_hash,
);

if (!passwordMatches) {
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
