/**
 * Errores de la aplicación.
 *
 * La idea es que los servicios lancen errores con un `statusCode` y que el
 * middleware de errores sea el único que decide cómo se serializan. Así las
 * rutas no repiten `res.status(...).json(...)`.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(message: string, statusCode = 400, details?: unknown) {
    super(message);
    // `new.target.name` conserva el nombre de la subclase en los logs.
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.details = details;
  }
}

/** 400: el cliente envió datos inválidos (Zod, parámetros, etc.). */
export class BadRequestError extends AppError {
  constructor(message = 'Solicitud inválida', details?: unknown) {
    super(message, 400, details);
  }
}

/** 401: falta autenticación o el token/credenciales no son válidos. */
export class UnauthorizedError extends AppError {
  constructor(message = 'No autorizado') {
    super(message, 401);
  }
}

/** 403: la cuenta está autenticada, pero esta acción está prohibida para ella (por ejemplo, límites de la cuenta demo). */
export class ForbiddenError extends AppError {
  constructor(message = 'Prohibido') {
    super(message, 403);
  }
}

/** 404: el recurso no existe o no pertenece al usuario autenticado. */
export class NotFoundError extends AppError {
  constructor(message = 'Recurso no encontrado') {
    super(message, 404);
  }
}

/** 409: choque con una restricción, por ejemplo un email duplicado. */
export class ConflictError extends AppError {
  constructor(message = 'Conflicto') {
    super(message, 409);
  }
}

/** 422: el contenido recibido no se puede procesar (p. ej. la URL no trae una vacante). */
export class UnprocessableError extends AppError {
  constructor(message = 'Contenido no procesable') {
    super(message, 422);
  }
}

/** 502: la API no pudo obtener el recurso externo solicitado (p. ej. descargar la URL de una vacante). */
export class BadGatewayError extends AppError {
  constructor(message = 'No se pudo obtener el recurso externo') {
    super(message, 502);
  }
}
