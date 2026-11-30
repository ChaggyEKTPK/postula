import type { ErrorRequestHandler } from 'express';
import { AppError } from '../lib/errors.js';

export const errorHandler: ErrorRequestHandler = (
    error,
    _req,
    res,
    _next,
) => {
    if (error instanceof AppError) {
        res.status(error.statusCode).json({
            error: error.message,
            details: error.details,
        });
        return;
    }

    console.error('Error no manejado:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
};
