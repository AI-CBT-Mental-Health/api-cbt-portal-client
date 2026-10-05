import { rateLimit, type RateLimitRequestHandler } from 'express-rate-limit';
import type { Request, Response } from 'express';
import { AppError, ERROR_CODES } from '../errors/AppError.js';
import { env } from '../../config/env.js';

function buildLimiter(max: number, message: string): RateLimitRequestHandler {
  return rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req: Request, _res: Response, next) => {
      next(new AppError(ERROR_CODES.RATE_LIMITED, message));
    },
  });
}

/** Limiter chung cho toan API. */
export const generalLimiter = buildLimiter(
  env.RATE_LIMIT_MAX,
  'Ban thao tac qua nhanh, vui long thu lai sau',
);

/** Limiter rieng cho /auth/* — chong brute-force dang nhap. */
export const authLimiter = buildLimiter(
  env.AUTH_RATE_LIMIT_MAX,
  'So lan thu dang nhap qua nhieu, vui long thu lai sau',
);

/** Limiter rieng cho ghi du lieu lam sang — bien dong, can canh giac. */
export const clinicalLimiter = buildLimiter(
  env.CLINICAL_RATE_LIMIT_MAX,
  'Ban cap nhat du lieu lam sang qua nhanh, vui long thu lai sau',
);
