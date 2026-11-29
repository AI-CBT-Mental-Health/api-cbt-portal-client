/**
 * Auth routes — dang ky, dang nhap, xoay token, dang xuat, hoi thong tin user.
 *
 * Token khong bao gio nam trong body response: chi nam trong httpOnly cookie.
 * Do la muc dich cua kieu xac thuc nay — JavaScript (ke ca script XSS) khong
 * doc duoc token. `GET /csrf` la noi duy nh FE lay CSRF token de gan header.
 */
import { Router, type Request } from 'express';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { authLimiter } from '../../../core/http/rateLimit.js';
import { logger } from '../../../core/logger/logger.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { AuthService, type RequestContext } from '../application/AuthService.js';
import { UniqueCodeService } from '../../identity/application/UniqueCodeService.js';
import { requireAuth } from './middleware.js';
import {
  clearAuthCookies,
  generateCsrfToken,
  readRefreshCookie,
  setAuthCookies,
} from './cookieAuth.js';
import { accessTokenMaxAgeMs } from '../domain/token.js';
import { type Db } from '../../../database/db.js';
import { loginSchema, registerSchema, type LoginInput, type RegisterInput } from './schemas.js';

function contextFrom(req: Request): RequestContext {
  return {
    ipAddress: req.ip ?? null,
    userAgent: req.headers['user-agent'] ?? null,
  };
}

/** Response chung cho cac flow thanh cong — KHONG chua token. */
function sessionResponse(result: { user: unknown; expiresIn: string }) {
  return { user: result.user, expiresIn: result.expiresIn };
}

export function createAuthRouter(db: Db): Router {
  const router = Router();
  const service = new AuthService(db, new UniqueCodeService(db));

  /**
   * GET /api/v1/auth/csrf — cap CSRF token cho FE.
   *
   * Public va phai goi DUOC nhin mot lan dau tien, truoc ca khi dang nhap, vi
   * FE can header CSRF de gui request doi state. Token duoc gan vao cookie
   * `httpOnly: false` de FE doc roi day lai trong header.
   */
  router.get(
    '/csrf',
    asyncHandler(async (req, res) => {
      const csrfToken = generateCsrfToken(req, res);
      res.json({ csrfToken });
      // `asyncHandler` yeu cau handler tra Promise; handler nay dong bo hoan toan
      // nên tra ve resolved promise de khop chu ky.
      await Promise.resolve();
    }),
  );

  router.post(
    '/register',
    authLimiter,
    validate({ body: registerSchema }),
    asyncHandler(async (req, res) => {
      const result = await service.register(req.body as RegisterInput, contextFrom(req));
      logger.info({ userId: result.user.id, role: result.user.role }, 'User registered');
      setAuthCookies(res, {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        accessMaxAgeMs: accessTokenMaxAgeMs(),
      });
      res.status(201).json(sessionResponse(result));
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
      setAuthCookies(res, {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        accessMaxAgeMs: accessTokenMaxAgeMs(),
      });
      res.json(sessionResponse(result));
    }),
  );

  /**
   * POST /api/v1/auth/refresh — xoay access token.
   *
   * Refresh token doc tu cookie (khong nhan body) va cookie duoc gan `path`
   * `/api/v1/auth` nen chi gui toi endpoint nay. Sau khi xoay, CSRF token cu
   * het hieu luc vi no gao voi session identifier cu — FE can lay token moi.
   */
  router.post(
    '/refresh',
    authLimiter,
    asyncHandler(async (req, res) => {
      const refreshToken = readRefreshCookie(req);
      if (!refreshToken) {
        throw new AppError(ERROR_CODES.UNAUTHENTICATED, 'Không có phiên đăng nhập');
      }

      const result = await service.refresh(refreshToken, contextFrom(req));
      setAuthCookies(res, {
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        accessMaxAgeMs: accessTokenMaxAgeMs(),
      });
      res.json(sessionResponse(result));
    }),
  );

  /**
   * POST /api/v1/auth/logout — thu hoi refresh token va xoa cookie.
   *
   * Luon tra 204 ke ca khi khong tim thay token: logout la idempotent, va bao
   * loi cho nguoi dung lam loang phien cua ho.
   */
  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const refreshToken = readRefreshCookie(req);
      if (refreshToken) {
        await service.logout(refreshToken);
      }
      clearAuthCookies(res);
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
