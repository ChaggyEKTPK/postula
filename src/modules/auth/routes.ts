import { Router } from 'express';
import { requireAuth, getAuthenticatedUserId } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import {
  loginSchema,
  registerSchema,
  type LoginInput,
  type RegisterInput,
} from './schemas.js';
import { getUserById, loginUser, registerUser } from './service.js';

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
