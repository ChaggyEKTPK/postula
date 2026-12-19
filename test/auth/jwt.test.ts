import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { signToken, verifyToken } from '../../src/lib/jwt.js';

describe('jwt', () => {
  it('firma y verifica un token con el mismo usuario', () => {
    const token = signToken('4f8f8f8f-0000-4000-8000-000000000000', 0);

    expect(verifyToken(token).sub).toBe('4f8f8f8f-0000-4000-8000-000000000000');
  });

  it('rechaza un token firmado con otro secreto', () => {
    const token = jwt.sign(
      { sub: 'otro-usuario' },
      'secreto-distinto-suficientemente-largo-1234',
      { algorithm: 'HS256' },
    );

    expect(() => verifyToken(token)).toThrow();
  });

  it('rechaza un token expirado', () => {
    const token = jwt.sign({ sub: 'usuario' }, env.JWT_SECRET, {
      algorithm: 'HS256',
      expiresIn: -1,
    });

    expect(() => verifyToken(token)).toThrow();
  });

  it('rechaza un token con alg "none"', () => {
    const header = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT' }),
    ).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ sub: 'usuario' }),
    ).toString('base64url');

    expect(() => verifyToken(`${header}.${payload}.`)).toThrow();
  });

  it('rechaza un token sin sub', () => {
    const token = jwt.sign({}, env.JWT_SECRET, { algorithm: 'HS256' });

    expect(() => verifyToken(token)).toThrow();
  });
});
