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

/**
 * Valida `req.body` contra el esquema y lo reemplaza por el dato ya
 * parseado, tipado y con defaults aplicados (trim, vacíos a `null`, etc.).
 *
 * Si no cumple, lanza `BadRequestError` con el detalle aplanado de Zod
 * para que el middleware de errores responda un 400 uniforme.
 */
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

/**
 * Valida los parámetros de ruta (por ejemplo `:id` como UUID) contra el
 * esquema y deja el resultado tipado en `req.params`.
 *
 * Un id mal formado responde 400 aquí, antes de llegar a la consulta SQL.
 */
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
