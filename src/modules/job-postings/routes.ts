import { Router, type Request } from 'express';
import {
  getAuthenticatedUserId,
  requireAuth,
} from '../../middleware/auth.js';
import { limitDemoWrites, limitWrites } from '../../middleware/rate-limit.js';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../../middleware/validate.js';
import { paginationQuerySchema } from '../../lib/pagination.js';
import type { PaginationQuery } from '../../lib/pagination.js';
import {
  importJobPostingSchema,
  jobPostingParamsSchema,
  type ImportJobPostingInput,
} from './schemas.js';
import {
  getJobPosting,
  importJobPosting,
  listJobPostings,
} from './service.js';

/**
 * Rutas de vacantes importadas por URL.
 *
 * `requireAuth` se monta una vez para todo el router. La importación cuenta
 * como escritura (descarga red y guarda una fila), así que también hereda
 * `limitWrites` y el límite demo más estricto, igual que las postulaciones.
 */
export const jobPostingsRouter = Router();

jobPostingsRouter.use(requireAuth);
// Tras autenticar ya hay `req.user`, que es la clave del límite de escrituras.
jobPostingsRouter.use(limitWrites);
jobPostingsRouter.use(limitDemoWrites);

/** Lee el `:id` de la vacante desde los parámetros ya validados por Zod. */
function getJobPostingId(req: Request): string {
  return (req.params as { id: string }).id;
}

// POST /job-postings/import-url -> descarga, extrae y guarda el borrador.
// 201 si el borrador es nuevo, 200 si la URL ya estaba importada.
jobPostingsRouter.post(
  '/import-url',
  validateBody(importJobPostingSchema),
  async (req, res) => {
    const { jobPosting, created } = await importJobPosting(
      getAuthenticatedUserId(req),
      (req.body as ImportJobPostingInput).url,
    );

    res.status(created ? 201 : 200).json({ jobPosting });
  },
);

// GET /job-postings?limit=&cursor= -> borradores del usuario, recientes primero.
jobPostingsRouter.get(
  '/',
  validateQuery(paginationQuerySchema),
  async (req, res) => {
    const result = await listJobPostings(
      getAuthenticatedUserId(req),
      res.locals.query as PaginationQuery,
    );

    res.json(result);
  },
);

// GET /job-postings/:id -> un borrador del usuario.
jobPostingsRouter.get(
  '/:id',
  validateParams(jobPostingParamsSchema),
  async (req, res) => {
    const jobPosting = await getJobPosting(
      getAuthenticatedUserId(req),
      getJobPostingId(req),
    );

    res.json({ jobPosting });
  },
);
