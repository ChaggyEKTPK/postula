import type { ErrorRequestHandler } from 'express';
import { AppError } from '../lib/errors.js';
import {
  isForeignKeyViolation,
  isNumericValueOutOfRange,
} from '../lib/pg-errors.js';

/**
 * Errores con `status` numérico que genera `express.json()` / body-parser:
 * JSON malformado (400), cuerpo demasiado grande (413), charset no soportado
 * (415). No son `AppError`, pero sí son errores del cliente.
 */
type HttpError = Error & { status: number };

/**
 * Reconoce los errores 4xx que generan `express.json()` / body-parser (JSON
 * malformado = 400, cuerpo demasiado grande = 413, charset no soportado =
 * 415). No son `AppError`, pero sí son errores del cliente y el manejador
 * central los traduce a JSON legible en vez de responder 500.
 */
function isHttpClientError(error: unknown): error is HttpError {
  return (
    error instanceof Error &&
    'status' in error &&
    typeof error.status === 'number' &&
    error.status >= 400 &&
    error.status < 500
  );
}

/**
 * Manejador central de errores.
 *
 * Reglas:
 * - Si la respuesta ya empezó a enviarse, no se puede escribir otra: se delega
 *   al manejador por defecto de Express cerrando la conexión.
 * - Los `AppError` conservan su mensaje y su código.
 * - Los errores 4xx de body-parser se traducen a JSON legible.
 * - Los errores de PostgreSQL del cliente (FK 23503 → 409, valor fuera de
 *   rango 22003 → 422) se responden en 4xx sin filtrar el detalle.
 * - Todo lo demás es 500 y se registra en el servidor, sin filtrar detalles al
 *   cliente (podrían incluir rutas, SQL o datos internos).
 */
export const errorHandler: ErrorRequestHandler = (
  error,
  req,
  res,
  next,
) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof AppError) {
    res.status(error.statusCode).json({
      error: error.message,
      details: error.details,
    });
    return;
  }

  if (isHttpClientError(error)) {
    res.status(error.status).json({
      error: error.status === 400 ? 'JSON inválido' : 'Solicitud inválida',
    });
    return;
  }

  // Errores de PostgreSQL atribuibles al cliente: el registro relacionado
  // ya no existe (FK) o un valor no cabe en su columna. Son 4xx, no 500, y
  // el mensaje es genérico para no filtrar nombres de restricciones/tablas.
  if (isForeignKeyViolation(error)) {
    res.status(409).json({
      error: 'El recurso relacionado ya no existe o fue modificado',
    });
    return;
  }

  if (isNumericValueOutOfRange(error)) {
    res.status(422).json({
      error: 'Un valor enviado está fuera del rango permitido',
    });
    return;
  }

  req.log.error({ err: error }, 'Error no manejado');
  res.status(500).json({ error: 'Error interno del servidor' });
};
