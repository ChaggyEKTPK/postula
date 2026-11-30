import type { RequestHandler } from 'express'; // Tipo de middleware de Express.
import { z } from 'zod';
import { BadRequestError } from '../lib/errors.js';

export function validateBody(schema: z.ZodType): RequestHandler {
    return (req, _res, next) => {
        const result = schema.safeParse(req.body);

        if (!result.success) {
            throw new BadRequestError( // Captura los errores síncronos y los pasa al middleware de errores.
                'Datos inválidos',
                z.flattenError(result.error),
            );
        }

        req.body = result.data; //Datos transformados, no los originales.
        next();
    };
}
