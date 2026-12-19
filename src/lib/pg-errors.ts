import { BadRequestError } from './errors.js';

/**
 * Utilidades para distinguir errores de PostgreSQL sin mirar el mensaje.
 *
 * El texto cambia con el idioma del servidor; el `code` SQLSTATE es estable.
 */

/** Forma mínima de un error de PostgreSQL: solo nos importa su código SQLSTATE. */
export type PgError = { code: string };

/**
 * Type guard: confirma que el valor desconocido es un error de PostgreSQL
 * con un código de texto, para poder comparar contra el SQLSTATE (23505,
 * 23514...) sin depender del mensaje, que cambia según el idioma del
 * servidor.
 */
export function isPgError(error: unknown): error is PgError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
  );
}

/** 23505: violación de unicidad (por ejemplo, un correo repetido). */
export function isUniqueViolation(error: unknown): boolean {
  return isPgError(error) && error.code === '23505';
}

/**
 * 23503: violación de llave foránea (el registro padre ya no existe).
 *
 * Escenario típico: la postulación se borró en otra pestaña entre el
 * chequeo de ownership y el INSERT del registro hijo. Es un conflicto
 * del estado actual, no un fallo del servidor: el manejador central lo
 * responde como 409 sin filtrar el detalle de la restricción.
 */
export function isForeignKeyViolation(error: unknown): boolean {
  return isPgError(error) && error.code === '23503';
}

/**
 * 22003: un valor numérico no cabe en la columna (p. ej. un entero fuera
 * del rango int32). También es un error del cliente (422), no un 500.
 */
export function isNumericValueOutOfRange(error: unknown): boolean {
  return isPgError(error) && error.code === '22003';
}

/**
 * Traduce una violación de `CHECK` (23514) a 400 y relanza cualquier otro
 * error. Normalmente Zod ya evita estos casos, pero un PATCH parcial puede
 * combinar un valor nuevo con otro ya guardado y romper la restricción.
 */
export function rethrowCheckViolation(
  error: unknown,
  message: string,
): never {
  if (isPgError(error) && error.code === '23514') {
    throw new BadRequestError(message);
  }

  throw error;
}
