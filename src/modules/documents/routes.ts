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
  createDocumentSchema,
  documentParamsSchema,
  updateDocumentSchema,
  type CreateDocumentInput,
  type UpdateDocumentInput,
} from './schemas.js';
import {
  createDocument,
  deleteDocument,
  listDocuments,
  updateDocument,
} from './service.js';

/**
 * Rutas de documentos, anidadas bajo `/applications/:id/documents`.
 *
 * `mergeParams` es necesario para que el router vea el `:id` de la
 * postulación. `requireAuth` y los límites de escritura ya se aplican en el
 * router de postulaciones.
 */
export const documentsRouter = Router({ mergeParams: true });

/** Lee el `:id` de la postulación desde los parámetros ya validados por Zod. */
function getApplicationId(req: Request): string {
  return (req.params as { id: string }).id;
}

/** Lee el `:documentId` del documento desde los parámetros ya validados por Zod. */
function getDocumentId(req: Request): string {
  return (req.params as { documentId: string }).documentId;
}

// GET /applications/:id/documents
documentsRouter.get(
  '/',
  validateParams(applicationParamsSchema),
  validateQuery(paginationQuerySchema),
  async (req, res) => {
    const result = await listDocuments(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      res.locals.query as PaginationQuery,
    );

    res.json(result);
  },
);

// POST /applications/:id/documents
documentsRouter.post(
  '/',
  validateParams(applicationParamsSchema),
  validateBody(createDocumentSchema),
  async (req, res) => {
    const document = await createDocument(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      req.body as CreateDocumentInput,
    );

    res.status(201).json({ document });
  },
);

// PATCH /applications/:id/documents/:documentId
documentsRouter.patch(
  '/:documentId',
  validateParams(documentParamsSchema),
  validateBody(updateDocumentSchema),
  async (req, res) => {
    const document = await updateDocument(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      getDocumentId(req),
      req.body as UpdateDocumentInput,
    );

    res.json({ document });
  },
);

// DELETE /applications/:id/documents/:documentId
documentsRouter.delete(
  '/:documentId',
  validateParams(documentParamsSchema),
  async (req, res) => {
    await deleteDocument(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      getDocumentId(req),
    );

    res.status(204).end();
  },
);
