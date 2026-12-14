import { Router } from 'express';
import {
  getAuthenticatedUserId,
  requireAuth,
} from '../../middleware/auth.js';
import { limitDemoWrites, limitWrites } from '../../middleware/rate-limit.js';
import { validateBody } from '../../middleware/validate.js';
import {
  putProfileSchema,
  type PutProfileInput,
} from './schemas.js';
import { getProfile, upsertProfile } from './service.js';

/**
 * Rutas del perfil profesional, bajo `/me/profile`.
 *
 * La lectura no gasta cupo de escrituras; el `PUT` sí cuenta como escritura
 * (también en la ventana reducida de cuentas demo), igual que el resto de
 * mutaciones autenticadas.
 */
export const profileRouter = Router();

profileRouter.use(requireAuth);
// Tras autenticar ya hay `req.user`, que es la clave del límite de escrituras.
profileRouter.use(limitWrites);
profileRouter.use(limitDemoWrites);

// GET /me/profile -> { profile } (null si aún no existe)
profileRouter.get('/', async (req, res) => {
  const profile = await getProfile(getAuthenticatedUserId(req));

  res.json({ profile });
});

// PUT /me/profile -> crea o reemplaza el perfil completo.
profileRouter.put(
  '/',
  validateBody(putProfileSchema),
  async (req, res) => {
    const profile = await upsertProfile(
      getAuthenticatedUserId(req),
      req.body as PutProfileInput,
    );

    res.json({ profile });
  },
);
