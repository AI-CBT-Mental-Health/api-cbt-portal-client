/**
 * Rate-limit middleware.
 *
 * 3 limiter cho 3 nhóm route: `general` (toàn API), `auth` (chống
 * brute-force), `clinical` (ghi dữ liệu lâm sàng — biến động).
 *
 * Mỗi limiter có thể bị admin tạm tắt qua UI (xem
 * `src/modules/admin/presentation/rateLimitAdmin.routes.ts`). Gate
 * `skip()` là O(1) (đọc `Map` in-memory) — không query DB mỗi request.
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
     * Admin toggle: nếu `isRateLimitDisabled(key)` → bỏ qua middleware hoàn
     * toàn, request đi tiếp. Default (cache rỗng) → false → áp dụng limiter
     * như cũ. Trả O(1) vì đọc `Map` in-memory, không I/O.
     *
     * `general` limiter là global (`app.use`) → áp cho cả control-plane
     * endpoint `/admin/rate-limit/*` và `/auth/csrf`. Nếu không miễn trừ,
     * admin đã vượt quota sẽ bị chặn 429 ngay tại endpoint bỏ rate-limit →
     * deadlock (không tài bật lại được). Xem `rateLimitControlPlane.ts`.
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
