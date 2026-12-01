import type { RequestHandler } from 'express';
import { z } from 'zod';
import { BadRequestError } from '../lib/errors.js';

/**
 * Validación de entrada con Zod.
 *
 * Cada helper devuelve un middleware. Si el dato no cumple el esquema, lanza
 * `BadRequestError` con el detalle de Zod; el middleware de errores lo convierte
 * en un 400 uniforme.
 */

/** Valida `req.body` y lo reemplaza por el dato ya parseado y tipado. */
export function validateBody(schema: z.ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      throw new BadRequestError('Datos inválidos', z.flattenError(result.error));
    }

    req.body = result.data;
    next();
  };
}

/** Valida parámetros de ruta, por ejemplo `:id` como UUID. */
export function validateParams(schema: z.ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
      throw new BadRequestError(
        'Parámetros inválidos',
        z.flattenError(result.error),
      );
    }

    req.params = result.data as typeof req.params;
    next();
  };
}

/**
 * Valida el query string.
 *
 * En Express 5 `req.query` es un getter de solo lectura, así que el resultado
 * se guarda en `res.locals.query` y la ruta lo lee de ahí en vez de mutar
 * `req.query`.
 */
export function validateQuery(schema: z.ZodType): RequestHandler {
  return (req, res, next) => {
    const result = schema.safeParse(req.query);

    if (!result.success) {
      throw new BadRequestError(
        'Consulta inválida',
        z.flattenError(result.error),
      );
    }

    res.locals.query = result.data;
    next();
  };
}
