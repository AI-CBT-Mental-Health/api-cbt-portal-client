/**
 * Rate-limit middleware.
 *
 * 3 limiter cho 3 nhom route: `general` (toan API), `auth` (chong
 * brute-force), `clinical` (ghi du lieu lam sang — bien dong).
 *
 * Moi limiter co the bi admin tam tat qua UI (xem
 * `src/modules/admin/presentation/rateLimitAdmin.routes.ts`). Gate
 * `skip()` la O(1) (doc `Map` in-memory) — khong query DB moi request.
 */
import { rateLimit, type RateLimitRequestHandler } from 'express-rate-limit';
import type { Request, Response } from 'express';
import { AppError, ERROR_CODES } from '../errors/AppError.js';
import { env } from '../../config/env.js';
import { isRateLimitDisabled } from './rateLimitConfig.js';
import { isRateLimitControlPlane } from './rateLimitControlPlane.js';
import type { RateLimitKey } from '../../database/rateLimitKeys.js';

function buildLimiter(
  key: RateLimitKey,
  max: number,
  message: string,
): RateLimitRequestHandler {
  return rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    limit: max,
    /**
     * Admin toggle: neu `isRateLimitDisabled(key)` → bo qua middleware hoan
     * toan, request di tiep. Default (cache rong) → false → ap dung limiter
     * nhu cu. Tra O(1) vi doc `Map` in-memory, khong I/O.
     *
     * `general` limiter la global (`app.use`) → apply cho ca control-plane
     * endpoint `/admin/rate-limit/*`. Neu khong mien tru, admin da vuot quota
     * se bi chan 429 ngay tai endpoint bo rate-limit → deadlock (khong tai
     * bat lai duoc). Xem `rateLimitControlPlane.ts`.
     */
    skip: (req) =>
      isRateLimitDisabled(key) ||
      (key === 'general' && isRateLimitControlPlane(req.originalUrl)),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req: Request, _res: Response, next) => {
      next(new AppError(ERROR_CODES.RATE_LIMITED, message));
    },
  });
}

/** Limiter chung cho toan API. */
export const generalLimiter = buildLimiter(
  'general',
  env.RATE_LIMIT_MAX,
  'Ban thao tac qua nhanh, vui long thu lai sau',
);

/** Limiter rieng cho /auth/* — chong brute-force dang nhap. */
export const authLimiter = buildLimiter(
  'auth',
  env.AUTH_RATE_LIMIT_MAX,
  'So lan thu dang nhap qua nhieu, vui long thu lai sau',
);

/** Limiter rieng cho ghi du lieu lam sang — bien dong, can canh giac. */
export const clinicalLimiter = buildLimiter(
  'clinical',
  env.CLINICAL_RATE_LIMIT_MAX,
  'Ban cap nhat du lieu lam sang qua nhanh, vui long thu lai sau',
);
