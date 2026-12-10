import { Router } from 'express';
import {
  getAuthenticatedUserId,
  requireAuth,
} from '../../middleware/auth.js';
import { getPublicStats, getStats } from './service.js';

/**
 * Estadísticas privadas del usuario autenticado.
 *
 * `requireAuth` se monta en el router para que cualquier ruta nueva quede
 * protegida por defecto.
 */
export const statsRouter = Router();

statsRouter.use(requireAuth);

statsRouter.get('/', async (req, res) => {
  const stats = await getStats(getAuthenticatedUserId(req));
  res.json(stats);
});

/**
 * Estadísticas públicas para el sitio.
 *
 * Solo devuelve agregados: nunca nombres, correos, IDs ni empresas concretas.
 * La caché de 60 segundos evita consultar la base en cada visita.
 */
export const publicStatsRouter = Router();

publicStatsRouter.get('/', async (_req, res) => {
  const stats = await getPublicStats();

  // Solo se cachea una respuesta correcta. Si la consulta falla, el error debe
  // llegar al cliente sin quedar guardado 60 segundos en cachés intermedias.
  res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  res.json(stats);
});
