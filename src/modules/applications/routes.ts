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
import { BadRequestError } from '../../lib/errors.js';
import { paginationQuerySchema } from '../../lib/pagination.js';
import type { PaginationQuery } from '../../lib/pagination.js';
import { checklistRouter } from '../checklist/routes.js';
import { contactsRouter } from '../contacts/routes.js';
import { documentsRouter } from '../documents/routes.js';
import { interviewsRouter } from '../interviews/routes.js';
import {
  applicationIdSchema,
  createApplicationSchema,
  listApplicationsQuerySchema,
  updateApplicationSchema,
  updateStatusSchema,
  type CreateApplicationInput,
  type ListApplicationsQuery,
  type UpdateApplicationInput,
  type UpdateStatusInput,
} from './schemas.js';
import {
  changeApplicationStatus,
  createApplication,
  createApplicationIdempotent,
  deleteApplication,
  exportApplicationsCsv,
  getApplicationById,
  listApplicationEvents,
  listApplications,
  updateApplication,
} from './service.js';

/**
 * Rutas de postulaciones.
 *
 * `requireAuth` se monta una vez para todo el router: cualquier ruta nueva bajo
 * `/applications` queda protegida por defecto.
 */
export const applicationsRouter = Router();

applicationsRouter.use(requireAuth);
// Tras autenticar ya hay `req.user`, que es la clave del límite de escrituras.
applicationsRouter.use(limitWrites);
// Las cuentas demo además tienen una ventana de escrituras más estricta.
applicationsRouter.use(limitDemoWrites);

// Subrecursos anidados. Cada router valida el `:id` y el ownership.
applicationsRouter.use('/:id/contacts', contactsRouter);
applicationsRouter.use('/:id/interviews', interviewsRouter);
applicationsRouter.use('/:id/documents', documentsRouter);
applicationsRouter.use('/:id/checklist', checklistRouter);

/**
 * Express 5 tipa los params como `string | string[]`. `validateParams` ya
 * garantizó que `id` es un UUID (string), así que aquí se estrecha el tipo.
 */
function getApplicationId(req: Request): string {
  return (req.params as { id: string }).id;
}

/**
 * Llave de idempotencia opcional del alta.
 *
 * Formato cerrado a propósito: 1–255 caracteres `[A-Za-z0-9_-]`. Sin
 * cabecera el comportamiento es el de siempre (crear); con una llave
 * malformada se responde 400 en vez de ignorarla en silencio.
 */
function getIdempotencyKey(req: Request): string | undefined {
  const key = req.header('idempotency-key');

  if (key === undefined) {
    return undefined;
  }

  if (!/^[A-Za-z0-9_-]{1,255}$/.test(key)) {
    throw new BadRequestError('Idempotency-Key inválida');
  }

  return key;
}

// POST /applications -> crea y registra el evento inicial.
// Con `Idempotency-Key`, un reintento con el mismo cuerpo devuelve la
// misma postulación con 200 en vez de duplicarla.
applicationsRouter.post(
  '/',
  validateBody(createApplicationSchema),
  async (req, res) => {
    const input = req.body as CreateApplicationInput;
    const key = getIdempotencyKey(req);

    if (key === undefined) {
      const application = await createApplication(
        getAuthenticatedUserId(req),
        input,
      );

      res.status(201).json({ application });
      return;
    }

    const { application, created } = await createApplicationIdempotent(
      getAuthenticatedUserId(req),
      input,
      key,
    );

    res.status(created ? 201 : 200).json({ application });
  },
);

// GET /applications?estado=&empresa=&desde=&hasta=&q=&limit=&cursor=
applicationsRouter.get(
  '/',
  validateQuery(listApplicationsQuerySchema),
  async (req, res) => {
    const result = await listApplications(
      getAuthenticatedUserId(req),
      res.locals.query as ListApplicationsQuery,
    );

    res.json(result);
  },
);

// GET /applications/export.csv -> descarga CSV de las postulaciones propias.
// Va antes de `/:id` para que Express no lo lea como un id «export.csv».
applicationsRouter.get('/export.csv', async (req, res) => {
  const csv = await exportApplicationsCsv(getAuthenticatedUserId(req));

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="postula-export.csv"',
  );
  res.send(csv);
});

/*
 * `/:id/estado` va antes de `/:id` para que quede claro el orden de rutas
 * específicas → genéricas. Express igual distingue por número de segmentos.
 */
applicationsRouter.patch(
  '/:id/estado',
  validateParams(applicationIdSchema),
  validateBody(updateStatusSchema),
  async (req, res) => {
    const result = await changeApplicationStatus(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      req.body as UpdateStatusInput,
    );

    res.json(result);
  },
);

applicationsRouter.get(
  '/:id/events',
  validateParams(applicationIdSchema),
  validateQuery(paginationQuerySchema),
  async (req, res) => {
    const result = await listApplicationEvents(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      res.locals.query as PaginationQuery,
    );

    res.json(result);
  },
);

applicationsRouter.get(
  '/:id',
  validateParams(applicationIdSchema),
  async (req, res) => {
    const result = await getApplicationById(
      getAuthenticatedUserId(req),
      getApplicationId(req),
    );

    res.json(result);
  },
);

applicationsRouter.patch(
  '/:id',
  validateParams(applicationIdSchema),
  validateBody(updateApplicationSchema),
  async (req, res) => {
    const application = await updateApplication(
      getAuthenticatedUserId(req),
      getApplicationId(req),
      req.body as UpdateApplicationInput,
    );

    res.json({ application });
  },
);

applicationsRouter.delete(
  '/:id',
  validateParams(applicationIdSchema),
  async (req, res) => {
    await deleteApplication(getAuthenticatedUserId(req), getApplicationId(req));
    res.status(204).end();
  },
);
