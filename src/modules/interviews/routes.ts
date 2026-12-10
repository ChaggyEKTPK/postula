import { Router, type Request } from 'express';
import { getAuthenticatedUserId } from '../../middleware/auth.js';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../../middleware/validate.js';
import { paginationQuerySchema } from '../../lib/pagination.js';
import type { PaginationQuery } from '../../lib/pagination.js';
import {
  applicationParamsSchema,
  createInterviewSchema,
  interviewParamsSchema,
  updateInterviewSchema,
  type CreateInterviewInput,
  type UpdateInterviewInput,
} from './schemas.js';
import {
  createInterview,
  deleteInterview,
  listInterviews,
  updateInterview,
} from './service.js';

/**
 * Rutas de entrevistas, anidadas bajo `/applications/:id/interviews`.
 *
 * `mergeParams` permite leer el `:id` de la postulación desde este router.
 */
export const interviewsRouter = Router({ mergeParams: true });

/** Lee el `:id` de la postulación desde los parámetros ya validados por Zod. */
function getApplicationId(req: Request): string {
  return (req.params as { id: string }).id;
}

/** Lee el `:interviewId` de la entrevista desde los parámetros ya validados por Zod. */
function getInterviewId(req: Request): string {
  return (req.params as { interviewId: string }).interviewId;
}

// GET /applications/:id/interviews
interviewsRouter.get(
  '/',
  validateParams(applicationParamsSchema),
  validateQuery(paginationQuerySchema),
  async (req, res) => {
    const result = await listInterviews(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      res.locals.query as PaginationQuery,
    );

    res.json(result);
  },
);

// POST /applications/:id/interviews
interviewsRouter.post(
  '/',
  validateParams(applicationParamsSchema),
  validateBody(createInterviewSchema),
  async (req, res) => {
    const interview = await createInterview(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      req.body as CreateInterviewInput,
    );

    res.status(201).json({ interview });
  },
);

// PATCH /applications/:id/interviews/:interviewId
interviewsRouter.patch(
  '/:interviewId',
  validateParams(interviewParamsSchema),
  validateBody(updateInterviewSchema),
  async (req, res) => {
    const interview = await updateInterview(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      getInterviewId(req),
      req.body as UpdateInterviewInput,
    );

    res.json({ interview });
  },
);

// DELETE /applications/:id/interviews/:interviewId
interviewsRouter.delete(
  '/:interviewId',
  validateParams(interviewParamsSchema),
  async (req, res) => {
    await deleteInterview(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      getInterviewId(req),
    );

    res.status(204).end();
  },
);
