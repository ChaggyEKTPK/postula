import type { RequestHandler } from 'express';
import { z } from 'zod';
import { BadRequestError } from '../lib/errors.js';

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

// Express 5 expone req.query como getter, así que no se muta directamente.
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
