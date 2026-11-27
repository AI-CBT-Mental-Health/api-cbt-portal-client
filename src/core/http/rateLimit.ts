/**
 * Rate-limit middleware.
 *
 * 3 limiter cho 3 nhóm route: `general` (toàn API), `auth` (chống
 * brute-force), `clinical` (ghi dữ liệu lâm sàng — biến động).
 *
 * Mặc định TẮT: limiter chỉ đếm request khi admin bật qua UI (xem
 * `src/modules/admin/presentation/rateLimitAdmin.routes.ts`). Gate
 * `skip()` là O(1) (đọc `Map` in-memory) — không query DB mỗi request.
 */
import { rateLimit, type RateLimitRequestHandler } from 'express-rate-limit';
import type { Request, Response } from 'express';
import { AppError, ERROR_CODES } from '../errors/AppError.js';
import { env } from '../../config/env.js';
import { isRateLimitEnabled } from './rateLimitConfig.js';
import { RedisRateLimitStore } from './redisRateLimitStore.js';
import { isRateLimitControlPlane } from './rateLimitControlPlane.js';
import type { RateLimitKey } from '../../database/rateLimitKeys.js';

/**
 * `skip()` của limiter: bỏ qua khi admin chưa bật key này.
 *
 * Khi `general` đang bật, control-plane (`/admin/rate-limit/*`, `/auth/csrf`)
 * vẫn được miễn trừ — nếu không admin đã vượt quota sẽ không tắt được
 * limiter (deadlock). Xem `rateLimitControlPlane.ts`.
 */
export function shouldSkipLimiter(key: RateLimitKey, originalUrl: string): boolean {
  if (!isRateLimitEnabled(key)) return true;
  return key === 'general' && isRateLimitControlPlane(originalUrl);
}

function buildLimiter(key: RateLimitKey, max: number, message: string): RateLimitRequestHandler {
  return rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    limit: max,
    store: new RedisRateLimitStore(key),
    skip: (req) => shouldSkipLimiter(key, req.originalUrl),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req: Request, _res: Response, next) => {
      next(new AppError(ERROR_CODES.RATE_LIMITED, message));
    },
  });
}

/** Limiter chung cho toàn API. */
export const generalLimiter = buildLimiter(
  'general',
  env.RATE_LIMIT_MAX,
  'Bạn thao tác quá nhanh, vui lòng thử lại sau',
);

/** Limiter riêng cho /auth/* — chống brute-force đăng nhập. */
export const authLimiter = buildLimiter(
  'auth',
  env.AUTH_RATE_LIMIT_MAX,
  'Số lần thử đăng nhập quá nhiều, vui lòng thử lại sau',
);

/** Limiter riêng cho ghi dữ liệu lâm sàng — biến động, cần cảnh giác. */
export const clinicalLimiter = buildLimiter(
  'clinical',
  env.CLINICAL_RATE_LIMIT_MAX,
  'Bạn cập nhật dữ liệu lâm sàng quá nhanh, vui lòng thử lại sau',
);
