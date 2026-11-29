import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { ROLES, type Role } from '../../../config/constants.js';

/** Set tra loi O(1) va tranh warning cua ESLint ve `readonly` array `includes`. */
const ROLE_SET: ReadonlySet<Role> = new Set(ROLES);
import { verifyAccessToken } from '../domain/token.js';
import { readAccessCookie } from './cookieAuth.js';

/**
 * Lay access token.
 *
 * Thu tu uu tien: cookie httpOnly (luon duoc gui) roi den `Authorization: Bearer`.
 * Giu fallback header de Swagger UI va test bang curl van su dung duoc — browser
 * trong docs khong co cookie cua domain nen chi cach nay con hoat dong.
 */
function extractToken(req: Request): string | null {
  const fromCookie = readAccessCookie(req);
  if (fromCookie) return fromCookie;

  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

/** Bat buoc dang nhap. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const token = extractToken(req);
  if (!token) {
    next(new AppError(ERROR_CODES.UNAUTHENTICATED));
    return;
  }

  try {
    const payload = verifyAccessToken(token);
    if (!payload) {
      next(new AppError(ERROR_CODES.UNAUTHENTICATED, 'Mã xác thực không hợp lệ'));
      return;
    }
    req.user = {
      id: payload.sub,
      email: payload.email,
      role: payload.role,
      fullName: payload.fullName,
    };
    next();
  } catch (error) {
    next(error);
  }
};

/** Cho phep xem request nhung khong bat buoc dang nhap. */
export const optionalAuth: RequestHandler = (req, _res, next) => {
  const token = extractToken(req);
  if (token) {
    try {
      const payload = verifyAccessToken(token);
      if (payload) {
        req.user = {
          id: payload.sub,
          email: payload.email,
          role: payload.role,
          fullName: payload.fullName,
        };
      }
    } catch {
      // Token het han o request khong bat buoc — bo qua.
    }
  }
  next();
};

/** Chi cho phep cac role da chon di qua. */
export function roleGuard(...allowed: Role[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(new AppError(ERROR_CODES.UNAUTHENTICATED));
      return;
    }
    if (!ROLE_SET.has(req.user.role) || !allowed.includes(req.user.role)) {
      next(
        new AppError(
          ERROR_CODES.FORBIDDEN,
          'Vai trò của bạn không được phép thực hiện thao tác này',
        ),
      );
      return;
    }
    next();
  };
}

/** Cho phep bat ky role nao da dang nhap. */
export const anyRole = (): RequestHandler => roleGuard(...ROLES);
