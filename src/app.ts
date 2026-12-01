import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pool } from './db/pool.js';
import { errorHandler } from './middleware/error.js';
import { authRouter, meRouter } from './modules/auth/routes.js';

export const app = express();

// Render está detrás de un proxy; esto hace que req.ip sea la IP del cliente.
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet());
app.use(express.json({ limit: '100kb' }));

// Limita intentos de registro/login por IP para frenar fuerza bruta.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Intenta de nuevo más tarde.' },
});

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/ready', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ready' });
  } catch (error) {
    console.error('Base de datos no disponible:', error);
    res.status(503).json({ status: 'not_ready' });
  }
});

app.use('/auth', authLimiter, authRouter);
app.use(meRouter);

app.use((_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada' });
});

app.use(errorHandler);
