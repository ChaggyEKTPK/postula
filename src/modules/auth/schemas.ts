import { z } from 'zod';

/**
 * Esquemas de entrada de autenticación.
 *
 * Validar aquí (y no en el servicio) mantiene la frontera clara: si algo llega
 * al servicio, ya tiene la forma y el tipo correctos.
 */

/**
 * Email canónico.
 *
 * `trim()` y `toLowerCase()` normalizan antes de validar, así `  A@X.com ` y
 * `a@x.com` son el mismo correo. La base refuerza esto con un índice único
 * sobre `lower(email)`.
 */
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'El correo es demasiado largo')
  .pipe(z.email('Correo inválido'));

/**
 * Contraseña de registro.
 *
 * El límite de 72 bytes viene de bcrypt: solo tiene en cuenta los primeros 72
 * bytes y truncar en silencio sería peor que rechazar.
 */
const passwordSchema = z
  .string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') <= 72,
    'La contraseña no puede superar 72 bytes',
  );

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  nombre: z
    .string()
    .trim()
    .min(1, 'El nombre es obligatorio')
    .max(120, 'El nombre no puede superar 120 caracteres'),
});

/**
 * Contraseña de login.
 *
 * A propósito no exige 8 caracteres: si una cuenta antigua tuviera una
 * contraseña más corta, el login debe poder intentarlo y responder 401 en vez
 * de 400. Solo se valida que venga y que no exceda el límite de bcrypt.
 */
/**
 * Contraseña actual al cambiarla (o al entrar): solo presencia y el tope de
 * bcrypt, por el mismo motivo que en el login.
 */
const currentPasswordSchema = z
  .string()
  .min(1, 'La contraseña es obligatoria')
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') <= 72,
    'La contraseña no puede superar 72 bytes',
  );

export const loginSchema = z.object({
  email: emailSchema,
  password: currentPasswordSchema,
});

/**
 * Cambio de contraseña autenticado (`POST /me/password`).
 *
 * La nueva contraseña sí debe cumplir las reglas del registro: es la que
 * va a quedar guardada (hasheada) si todo sale bien.
 */
export const changePasswordSchema = z.object({
  password_actual: currentPasswordSchema,
  password_nueva: passwordSchema,
});

/**
 * Borrado de cuenta autenticado (`DELETE /me`).
 *
 * Exige la contraseña actual además del JWT: un token robado permitiría
 * leer y exportar los datos, pero no destruir la cuenta sin conocer la
 * contraseña. Reusa `currentPasswordSchema` (solo presencia y tope de
 * bcrypt), igual que el login.
 */
export const deleteMeSchema = z.object({
  password: currentPasswordSchema,
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type DeleteMeInput = z.infer<typeof deleteMeSchema>;
