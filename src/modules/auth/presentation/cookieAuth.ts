/**
 * Cookie phiên + CSRF (signed double-submit).
 *
 * Access/refresh token nằm trong httpOnly cookie nên JavaScript không đọc
 * được: XSS không lấy được token. Đổi lại, browser tự gửi cookie kèm MỌI
 * request — kể cả request từ trang khác — nên bắt buộc phải có CSRF guard.
 *
 * Cách làm theo OWASP CSRF Prevention Cheat Sheet (Signed Double-Submit):
 *   - Cookie CSRF `httpOnly: false` để FE đọc được rồi gửi lại trong header
 *     `X-CSRF-Token`.
 *   - Token là HMAC khoá theo session identifier (refresh token), nên kẻ tấn
 *     công có ghi đè cookie cũng không tạo được chữ ký hợp lệ.
 *   - `getCsrfTokenFromRequest` chỉ đọc ĐÚNG MỘT nguồn (header) — không có
 *     fallback chain, vì fallback là nơi thư viện CSRF hay bị lách.
 */
import { doubleCsrf } from 'csrf-csrf';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../../../config/env.js';
import { AppError } from '../../../core/errors/AppError.js';

/** Cookie access token — gửi kèm mọi request có bảo vệ. */
export const ACCESS_COOKIE = 'cbt_access';

/**
 * Cookie refresh token — CHỈ gửi tới endpoint dưới `/auth`.
 * Giới hạn `path` làm giảm bề mặt tấn công: token thời hạn 7 ngày không bị lộ
 * ở mọi request như access token.
 */
export const REFRESH_COOKIE = 'cbt_refresh';

const CSRF_COOKIE_SECURE = 'cbt.csrf';
const CSRF_COOKIE_DEV = 'cbt-csrf';

/** Tên cookie CSRF tuỳ môi trường. */
export const CSRF_COOKIE_NAME = env.COOKIE_SECURE ? CSRF_COOKIE_SECURE : CSRF_COOKIE_DEV;

/** Header FE gửi kèm mọi request đổi state. */
export const CSRF_HEADER = 'x-csrf-token';

const secure = env.COOKIE_SECURE;
const sameSite = env.COOKIE_SAME_SITE;

/**
 * `__Host-` prefix chỉ hợp lệ khi `Secure` (browser từ chối nếu không), nên
 * chỉ dùng ở production. Ở dev HTTP phải dùng tên thường.
 */
const csrfCookieName = secure ? `__Host-${CSRF_COOKIE_SECURE}` : CSRF_COOKIE_DEV;

/**
 * Endpoint duoc mien CSRF.
 *
 * - `/auth/csrf` | `/login` | `/register`: cap phien moi, user chua co token.
 * - `/auth/refresh`: doi token. CSRF token gao voi session identifier (refresh
 *   token) nen attacker khong co gia tri do de tao CSRF token hop le.
 * - `/auth/logout`: chi thu hoi token, khong doi du lieu lam sang.
 */
const CSRF_EXEMPT_PATHS = new Set([
  '/auth/csrf',
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
]);

/**
 * Express rut prefix khi router duoc mount vao `baseUrl`, nen `req.path` la
 * duong dan tuong doi so voi `/api/v1` — dung no de so sanh.
 */
function isCsrfExempt(req: Request): boolean {
  return CSRF_EXEMPT_PATHS.has(req.path);
}

/**
 * `doubleCsrfProtection` nem loi tu `http-errors` (khong phai `AppError`), neu
 * de vay `errorHandler` se coi nhu loi la → 500 thay vi 403. Boc lai de moi
 * response loi deu dung envelope `{ error: { code, message } }` cua BE.
 */
function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  doubleCsrfProtection(req, res, (err?: unknown) => {
    if (err) {
      next(AppError.forbidden('CSRF token khong hop le hoac thieu'));
      return;
    }
    next();
  });
}

export { csrfProtection };

export const { doubleCsrfProtection, generateCsrfToken } = doubleCsrf({
  getSecret: () => env.CSRF_SECRET,
  /**
   * Gắn token với phiên hiện tại.
   *
   * Dùng ACCESS token làm định danh, KHÔNG dùng refresh token: cookie
   * `cbt_refresh` bị giới hạn `path=/api/v1/auth` nên không được gửi tới các
   * endpoint khác (`/clients/...`), dẫn tới `getSessionIdentifier` trả về
   * rỗng và mọi request đổi state đều bị 403.
   *
   * Access token cũng xoay theo phiên (15 phút) nên vẫn đạt mục tiêu: token
   * CSRF cũ mất hiệu lực sau mỗi lần refresh, chặn việc dùng lại token bị bắt.
   */
  getSessionIdentifier: (req: Request) => readAccessCookie(req) ?? '',
  cookieName: csrfCookieName,
  cookieOptions: {
    httpOnly: false,
    secure,
    sameSite,
    path: '/',
  },
  getCsrfTokenFromRequest: (req: Request) => {
    // `csrf-csrf` khai bao `x-csrf-token` trong `IncomingHttpHeaders` nen
    // gia tri la `any` — ep ve string truoc khi tra de khong lan `any` ra ngoai.
    const raw: unknown = req.headers[CSRF_HEADER];
    if (Array.isArray(raw)) {
      const first: unknown = raw[0];
      return typeof first === 'string' ? first : null;
    }
    return typeof raw === 'string' ? raw : null;
  },
  /**
   * Endpoint cap phien moi (login/register/csrf) va xoay token chua co session
   * identifier nen khong the gan CSRF token hop le — xem `CSRF_EXEMPT_PATHS`.
   */
  skipCsrfProtection: isCsrfExempt,
  errorConfig: {
    statusCode: 403,
    message: 'CSRF token khong hop le',
    code: 'EBADCSRFTOKEN',
  },
});

/** Cookie options dùng chung cho cookie phiên. */
const sessionCookieBase = {
  httpOnly: true as const,
  secure,
  sameSite,
  domain: env.COOKIE_DOMAIN,
};

/** Set cookie phiên sau khi đăng nhập / refresh thành công. */
export function setAuthCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken: string; accessMaxAgeMs: number },
): void {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...sessionCookieBase,
    path: '/',
    maxAge: tokens.accessMaxAgeMs,
  });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...sessionCookieBase,
    path: '/api/v1/auth',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

/** Xoá cookie phiên (đăng xuất). `maxAge: 0` = xoá ngay. */
export function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, { ...sessionCookieBase, path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...sessionCookieBase, path: '/api/v1/auth' });
}

/** Đọc access token từ cookie (middleware auth sử dụng). */
export function readAccessCookie(req: Request): string | null {
  return readCookie(req, ACCESS_COOKIE);
}

/** Đọc refresh token từ cookie (dùng cho CSRF session identifier). */
export function readRefreshCookie(req: Request): string | null {
  return readCookie(req, REFRESH_COOKIE);
}

/**
 * @param {Request} req
 * @param {string} name
 * @returns {string|null}
 */
function readCookie(req: Request, name: string): string | null {
  const raw: unknown = req.cookies?.[name];
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}
