import { z } from 'zod';

/**
 * Helpers de validación compartidos por los esquemas de los módulos.
 *
 * Antes cada módulo repetía el tratamiento de la cadena vacía, las fechas de
 * calendario y las URL http/https. Centralizarlos evita que una regla se
 * corrija en un sitio y quede distinta en otro.
 */

/** La cadena vacía de un formulario se trata como “campo sin valor”. */
export function emptyToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

/**
 * La cadena vacía enviada a un campo ANULABLE se trata como `null`
 * (limpiar el campo): así un PATCH con `""` borra el valor en vez de
 * guardar la cadena vacía o ignorar el cambio. Solo debe usarse en
 * campos cuya columna admite NULL.
 */
export function emptyToNull(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? null : value;
}

/**
 * Fecha en formato ISO `YYYY-MM-DD`.
 *
 * Además del formato se comprueba que la fecha exista de verdad: `Date.parse`
 * acepta cosas como `2026-02-31` y las desborda al mes siguiente.
 */
export const fechaCalendarioSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: YYYY-MM-DD')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return (
      !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  }, 'La fecha no existe');

/**
 * URL opcional o anulable. Solo se aceptan http/https.
 *
 * `presence` conserva la diferencia entre los cuerpos que aceptan `null`
 * (campos anulables de la base) y los que solo omiten el campo.
 */
export function httpUrlSchema(
  max = 2048,
  presence: 'optional' | 'nullish' = 'optional',
) {
  const base = z
    .string()
    .trim()
    .max(max, 'La URL es demasiado larga')
    .refine((value) => {
      try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
      } catch {
        return false;
      }
    }, 'URL inválida');

  return z.preprocess(
    emptyToUndefined,
    presence === 'nullish' ? base.nullish() : base.optional(),
  );
}
