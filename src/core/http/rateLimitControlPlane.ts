/**
 * Control-plane exemption cho rate-limit.
 *
 * ## Vấn đề
 *
 * `app.use(generalLimiter)` áp limiter cho **mọi** route. Khi admin đã vượt
 * quota (100 req / 15 phút), chính endpoint quản lý rate-limit cũng bị 429 →
 * admin **không tự bật lại được**. Đây là deadlock của control-plane: công cụ
 * dùng để gỡ lỗi lại bị chính lỗi đó chặn.
 *
 * Ngoài ra, khi admin cố tình tắt `general` limiter, các request tới
 * endpoint toggle vẫn nên đi qua bình thường — chúng là request quản trị,
 * không phải traffic người dùng.
 *
 * ## Vì sao `/auth/csrf` cũng phải miễn
 *
 * FE lấy CSRF token qua `GET /auth/csrf` trước mọi request đổi state
 * (signed double-submit cookie). Endpoint này **không** nằm trong
 * `CSRF_EXEMPT_PATHS` (chỉ exempt CSRF *check*, không exempt *limiter*).
 *
 * Nếu `/auth/csrf` bị general limiter chặn → không lấy được token → mọi PATCH
 * đổi state trả 403 "CSRF token không hợp lệ" → admin vẫn không bật lại
 * được. Đây là deadlock thứ 2, cùng gốc với deadlock thứ 1.
 *
 * ## Cách sửa
 *
 * Route bảo vệ (control-plane) được miễn trừ khỏi `general` limiter. Các
 * limiter chuyên biệt (`auth`, `clinical`) không miễn trừ — chúng gắn ở
 * route cụ thể, không phải global, nên không gây deadlock.
 *
 * ## Tại sao không dùng `req.user.role === 'admin'`
 *
 * Nếu miễn trừ theo role thì kẻ tấn công đã đăng nhập (bất kỳ admin nào) đều
 * né được limiter. Miễn trừ theo **path** giữ hẹp: chỉ đúng vài endpoint
 * quản trị là bypass, mọi request khác vẫn bị đếm.
 */

/**
 * Path (tương đối so với `API_PREFIX`) được miễn trừ khỏi `general` limiter.
 *
 * Dùng `req.originalUrl` vì `app.use(generalLimiter)` được mount ở tầng app
 * (không phải trong router v1) → `req.path` lúc đó là full path.
 */
const CONTROL_PLANE_PATHS = [
  '/admin/rate-limit/config',
  '/admin/rate-limit/toggle',
  /** Cấp CSRF token — dependency bắt buộc của PATCH toggle. */
  '/auth/csrf',
] as const;

/** Prefix API để so khớp path tuyệt đối. */
const API_PREFIX = '/api/v1';

/**
 * Route này có phải control-plane của rate-limit không?
 *
 * @param path - `req.originalUrl` hoặc `req.path` (đã bao gồm query string
 *   nếu là `originalUrl`).
 */
export function isRateLimitControlPlane(path: string): boolean {
  // Bỏ query string + hash.
  const clean = path.split('?')[0] ?? path;
  // Bỏ prefix API nếu có.
  const relative = clean.startsWith(API_PREFIX)
    ? clean.slice(API_PREFIX.length)
    : clean;
  if (!relative.startsWith('/')) return false;
  return CONTROL_PLANE_PATHS.some(
    (p) => relative === p || relative === `${p}/`,
  );
}