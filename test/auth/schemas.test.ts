import { describe, expect, it } from 'vitest';
import { loginSchema, registerSchema } from '../../src/modules/auth/schemas.js';

describe('registerSchema', () => {
  it('normaliza el correo a minúsculas y sin espacios', () => {
    const result = registerSchema.parse({
      email: '  Diego@Example.COM ',
      password: 'Password123!',
      nombre: 'Diego',
    });

    expect(result.email).toBe('diego@example.com');
  });

  it('rechaza un correo inválido', () => {
    const result = registerSchema.safeParse({
      email: 'no-es-correo',
      password: 'Password123!',
      nombre: 'Diego',
    });

    expect(result.success).toBe(false);
  });

  it('rechaza contraseñas de menos de 8 caracteres', () => {
    const result = registerSchema.safeParse({
      email: 'diego@example.com',
      password: 'corta',
      nombre: 'Diego',
    });

    expect(result.success).toBe(false);
  });

  it('acepta 72 bytes y rechaza 73', () => {
    // "á" ocupa 2 bytes en UTF-8.
    const limite = 'á'.repeat(36);
    const excedido = 'á'.repeat(36) + 'a';

    expect(
      registerSchema.safeParse({
        email: 'diego@example.com',
        password: limite,
        nombre: 'Diego',
      }).success,
    ).toBe(true);

    expect(
      registerSchema.safeParse({
        email: 'diego@example.com',
        password: excedido,
        nombre: 'Diego',
      }).success,
    ).toBe(false);
  });

  it('exige el nombre', () => {
    const result = registerSchema.safeParse({
      email: 'diego@example.com',
      password: 'Password123!',
      nombre: '   ',
    });

    expect(result.success).toBe(false);
  });
});

describe('loginSchema', () => {
  it('acepta contraseñas cortas para no filtrar la longitud almacenada', () => {
    const result = loginSchema.safeParse({
      email: 'diego@example.com',
      password: 'corta',
    });

    expect(result.success).toBe(true);
  });

  it('rechaza contraseña vacía', () => {
    const result = loginSchema.safeParse({
      email: 'diego@example.com',
      password: '',
    });

    expect(result.success).toBe(false);
  });
});
