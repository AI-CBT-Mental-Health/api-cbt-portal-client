import { Router, type Request } from 'express';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { authLimiter } from '../../../core/http/rateLimit.js';
import { logger } from '../../../core/logger/logger.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { AuthService, type RequestContext } from '../application/AuthService.js';
import { requireAuth } from './middleware.js';
import {
  loginSchema,
  refreshSchema,
  registerSchema,
  type LoginInput,
  type RefreshInput,
  type RegisterInput,
} from './schemas.js';

function contextFrom(req: Request): RequestContext {
  return {
    ipAddress: req.ip ?? null,
    userAgent: req.headers['user-agent'] ?? null,
  };
}

export function createAuthRouter(dataSource: DataSource): Router {
  const router = Router();
  const service = new AuthService(dataSource);

  router.post(
    '/register',
    authLimiter,
    validate({ body: registerSchema }),
    asyncHandler(async (req, res) => {
      const result = await service.register(req.body as RegisterInput, contextFrom(req));
      logger.info({ userId: result.user.id, role: result.user.role }, 'User registered');
      res.status(201).json(result);
    }),
  );

  router.post(
    '/login',
    authLimiter,
    validate({ body: loginSchema }),
    asyncHandler(async (req, res) => {
      const { email, password } = req.body as LoginInput;
      const result = await service.login(email, password, contextFrom(req));
      logger.info({ userId: result.user.id, role: result.user.role }, 'User logged in');
      res.json(result);
    }),
  );

  router.post(
    '/refresh',
    authLimiter,
    validate({ body: refreshSchema }),
    asyncHandler(async (req, res) => {
      const { refreshToken } = req.body as RefreshInput;
      const result = await service.refresh(refreshToken, contextFrom(req));
      res.json(result);
    }),
  );

  router.post(
    '/logout',
    validate({ body: refreshSchema }),
    asyncHandler(async (req, res) => {
      const { refreshToken } = req.body as RefreshInput;
      await service.logout(refreshToken);
      res.status(204).send();
    }),
  );

  router.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!req.user) throw new AppError(ERROR_CODES.UNAUTHENTICATED);
      const user = await service.me(req.user.id);
      res.json(user);
    }),
  );

  return router;
}
