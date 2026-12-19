import { Router } from 'express';
import { requireAuth, getAuthenticatedUserId } from '../../middleware/auth.js';
import { ForbiddenError } from '../../lib/errors.js';
import { isDemoEmail } from '../../lib/demo.js';
import { limitDemoWrites, limitWrites } from '../../middleware/rate-limit.js';
import { validateBody } from '../../middleware/validate.js';
import {
  changePasswordSchema,
  deleteMeSchema,
  loginSchema,
  registerSchema,
  type ChangePasswordInput,
  type DeleteMeInput,
  type LoginInput,
  type RegisterInput,
} from './schemas.js';
import {
  changePassword,
  deleteUser,
  getUserById,
  loginUser,
  registerUser,
} from './service.js';

/**
 * Rutas HTTP de autenticación.
 *
 * Este archivo solo traduce HTTP ↔ servicio: valida, llama y elige el código de
 * estado. La lógica (hash, SQL, JWT) vive en `service.ts`.
 */

export const authRouter = Router();

// POST /auth/register -> 201 con el usuario público (nunca el hash).
authRouter.post(
  '/register',
  validateBody(registerSchema),
  async (req, res) => {
    const user = await registerUser(req.body as RegisterInput);
    res.status(201).json({ user });
  },
);

// POST /auth/login -> 200 con { token, user }.
authRouter.post('/login', validateBody(loginSchema), async (req, res) => {
  const result = await loginUser(req.body as LoginInput);
  res.json(result);
});

/**
 * Router aparte para `/me` porque cuelga de la raíz, no de `/auth`.
 *
 * `requireAuth` se ejecuta antes del handler: si no hay token válido, la
 * petición ni siquiera llega aquí.
 */
export const meRouter = Router();

meRouter.get('/me', requireAuth, async (req, res) => {
  const user = await getUserById(getAuthenticatedUserId(req));
  res.json({ user });
});

// POST /me/password -> 204. Cambia la contraseña previa verificación de la
// actual. Cuenta como escritura (límites por usuario); las cuentas demo
// reciben 403 desde el servicio, igual que con DELETE /me.
meRouter.post(
  '/me/password',
  requireAuth,
  limitWrites,
  limitDemoWrites,
  validateBody(changePasswordSchema),
  async (req, res) => {
    await changePassword(
      getAuthenticatedUserId(req),
      req.body as ChangePasswordInput,
    );
    res.status(204).end();
  },
);

// DELETE /me -> 204. Borra la cuenta y sus datos en cascada, previa
// verificación de la contraseña actual (un JWT robado no basta para
// destruir la cuenta). Las cuentas demo no pueden borrarse por API (403):
// la de entrevista la retira el dueño con `db:demo-interview:delete`, y
// las efímeras caducan con la limpieza diaria. Así nadie destruye la
// cuenta compartida a mitad de una prueba.
meRouter.delete(
  '/me',
  requireAuth,
  limitWrites,
  limitDemoWrites,
  validateBody(deleteMeSchema),
  async (req, res) => {
    if (isDemoEmail(req.user?.email)) {
      throw new ForbiddenError(
        'Las cuentas demo no pueden eliminarse por la API',
      );
    }

    await deleteUser(getAuthenticatedUserId(req), req.body as DeleteMeInput);
    res.status(204).end();
  },
);
