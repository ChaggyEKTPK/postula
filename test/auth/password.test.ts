import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/lib/password.js';

describe('password', () => {
  it('genera un hash bcrypt distinto del texto plano', async () => {
    const hash = await hashPassword('Password123!');

    expect(hash).not.toBe('Password123!');
    expect(hash.startsWith('$2')).toBe(true);
  });

  it('valida la contraseña correcta y rechaza la incorrecta', async () => {
    const hash = await hashPassword('Password123!');

    await expect(verifyPassword('Password123!', hash)).resolves.toBe(true);
    await expect(verifyPassword('OtraPassword1!', hash)).resolves.toBe(false);
  });

  it('usa un salt distinto en cada hash', async () => {
    const [primero, segundo] = await Promise.all([
      hashPassword('Password123!'),
      hashPassword('Password123!'),
    ]);

    expect(primero).not.toBe(segundo);
  });
});
