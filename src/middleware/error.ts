import type { ErrorRequestHandler } from 'express';
import { AppError } from '../lib/errors.js';

type HttpError = Error & { status: number };

function isHttpClientError(error: unknown): error is HttpError {
  return (
    error instanceof Error &&
    'status' in error &&
    typeof error.status === 'number' &&
    error.status >= 400 &&
    error.status < 500
  );
}

export const errorHandler: ErrorRequestHandler = (
  error,
  _req,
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

  // Errores de express.json() y body-parser: JSON malformado (400),
  // cuerpo demasiado grande (413), codificación no soportada (415), etc.
  if (isHttpClientError(error)) {
    res.status(error.status).json({
      error: error.status === 400 ? 'JSON inválido' : 'Solicitud inválida',
    });
    return;
  }

  console.error('Error no manejado:', error);
  res.status(500).json({ error: 'Error interno del servidor' });
};
