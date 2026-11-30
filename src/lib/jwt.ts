import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 días

export type AuthTokenPayload = {
    sub: string;
};

export function signToken(userId: string): string {
    return jwt.sign({ sub: userId }, env.JWT_SECRET, {
        algorithm: 'HS256',
        expiresIn: TOKEN_TTL_SECONDS,
    });
}

export function verifyToken(token: string): AuthTokenPayload {
    const payload = jwt.verify(token, env.JWT_SECRET, {
        algorithms: ['HS256'],
    });

    if (typeof payload === 'string' || typeof payload.sub !== 'string') {
        throw new Error('Token inválido');
    }

    return { sub: payload.sub };
}
