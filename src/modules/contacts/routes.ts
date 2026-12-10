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
  contactParamsSchema,
  createContactSchema,
  updateContactSchema,
  type CreateContactInput,
  type UpdateContactInput,
} from './schemas.js';
import {
  createContact,
  deleteContact,
  listContacts,
  updateContact,
} from './service.js';

/**
 * Rutas de contactos, anidadas bajo `/applications/:id/contacts`.
 *
 * `mergeParams` es necesario para que el router vea el `:id` de la
 * postulación. `requireAuth` ya se aplica en el router de postulaciones.
 */
export const contactsRouter = Router({ mergeParams: true });

/** Lee el `:id` de la postulación desde los parámetros ya validados por Zod. */
function getApplicationId(req: Request): string {
  return (req.params as { id: string }).id;
}

/** Lee el `:contactId` del contacto desde los parámetros ya validados por Zod. */
function getContactId(req: Request): string {
  return (req.params as { contactId: string }).contactId;
}

// GET /applications/:id/contacts
contactsRouter.get(
  '/',
  validateParams(applicationParamsSchema),
  validateQuery(paginationQuerySchema),
  async (req, res) => {
    const result = await listContacts(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      res.locals.query as PaginationQuery,
    );

    res.json(result);
  },
);

// POST /applications/:id/contacts
contactsRouter.post(
  '/',
  validateParams(applicationParamsSchema),
  validateBody(createContactSchema),
  async (req, res) => {
    const contact = await createContact(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      req.body as CreateContactInput,
    );

    res.status(201).json({ contact });
  },
);

// PATCH /applications/:id/contacts/:contactId
contactsRouter.patch(
  '/:contactId',
  validateParams(contactParamsSchema),
  validateBody(updateContactSchema),
  async (req, res) => {
    const contact = await updateContact(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      getContactId(req),
      req.body as UpdateContactInput,
    );

    res.json({ contact });
  },
);

// DELETE /applications/:id/contacts/:contactId
contactsRouter.delete(
  '/:contactId',
  validateParams(contactParamsSchema),
  async (req, res) => {
    await deleteContact(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      getContactId(req),
    );

    res.status(204).end();
  },
);
