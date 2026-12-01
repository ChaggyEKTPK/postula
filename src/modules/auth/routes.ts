import { Router } from 'express';
import { UnauthorizedError } from '../../lib/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import {
  loginSchema,
  registerSchema,
  type LoginInput,
  type RegisterInput,
} from './schemas.js';
import { getUserById, loginUser, registerUser } from './service.js';

export const authRouter = Router();

authRouter.post(
  '/register',
  validateBody(registerSchema),
  async (req, res) => {
    const user = await registerUser(req.body as RegisterInput);
    res.status(201).json({ user });
  },
);

authRouter.post('/login', validateBody(loginSchema), async (req, res) => {
  const result = await loginUser(req.body as LoginInput);
  res.json(result);
});

export const meRouter = Router();

meRouter.get('/me', requireAuth, async (req, res) => {
  const userId = req.user?.id;

  if (!userId) {
    throw new UnauthorizedError('Token no proporcionado');
  }

  const user = await getUserById(userId);
  res.json({ user });
});
