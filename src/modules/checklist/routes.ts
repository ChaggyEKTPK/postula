import { Router, type Request } from 'express';
import { getAuthenticatedUserId } from '../../middleware/auth.js';
import {
  validateBody,
  validateParams,
} from '../../middleware/validate.js';
import {
  applicationParamsSchema,
  checklistItemParamsSchema,
  createChecklistItemSchema,
  updateChecklistItemSchema,
  type CreateChecklistItemInput,
  type UpdateChecklistItemInput,
} from './schemas.js';
import {
  createChecklistItem,
  deleteChecklistItem,
  listChecklistItems,
  updateChecklistItem,
} from './service.js';

/**
 * Rutas del checklist, anidadas bajo `/applications/:id/checklist`.
 *
 * `mergeParams` es necesario para que el router vea el `:id` de la
 * postulación. `requireAuth` y los límites de escritura ya se aplican en el
 * router de postulaciones.
 */
export const checklistRouter = Router({ mergeParams: true });

/** Lee el `:id` de la postulación desde los parámetros ya validados por Zod. */
function getApplicationId(req: Request): string {
  return (req.params as { id: string }).id;
}

/** Lee el `:itemId` del paso desde los parámetros ya validados por Zod. */
function getItemId(req: Request): string {
  return (req.params as { itemId: string }).itemId;
}

// GET /applications/:id/checklist
checklistRouter.get(
  '/',
  validateParams(applicationParamsSchema),
  async (req, res) => {
    const result = await listChecklistItems(
      getAuthenticatedUserId(req),
      getApplicationId(req),
    );

    res.json(result);
  },
);

// POST /applications/:id/checklist
checklistRouter.post(
  '/',
  validateParams(applicationParamsSchema),
  validateBody(createChecklistItemSchema),
  async (req, res) => {
    const item = await createChecklistItem(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      req.body as CreateChecklistItemInput,
    );

    res.status(201).json({ item });
  },
);

// PATCH /applications/:id/checklist/:itemId
checklistRouter.patch(
  '/:itemId',
  validateParams(checklistItemParamsSchema),
  validateBody(updateChecklistItemSchema),
  async (req, res) => {
    const item = await updateChecklistItem(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      getItemId(req),
      req.body as UpdateChecklistItemInput,
    );

    res.json({ item });
  },
);

// DELETE /applications/:id/checklist/:itemId
checklistRouter.delete(
  '/:itemId',
  validateParams(checklistItemParamsSchema),
  async (req, res) => {
    await deleteChecklistItem(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      getItemId(req),
    );

    res.status(204).end();
  },
);
