/**
 * Control-plane exemption — unit test.
 *
 * Canh hành vi: endpoint quản lý rate-limit phải LUÔN gọi được, kể cả khi
 * admin đã vượt quota — nếu không, admin không tự bật lại được (deadlock).
 *
 * Chay: npx vitest run tests/unit/core/rateLimitControlPlane.test.ts
 */
import { describe, expect, it } from 'vitest';

import { isRateLimitControlPlane } from '../../../src/core/http/rateLimitControlPlane.js';

describe('isRateLimitControlPlane', () => {
  it('nhận diện path config và toggle (có prefix /api/v1)', () => {
    expect(isRateLimitControlPlane('/api/v1/admin/rate-limit/config')).toBe(true);
    expect(isRateLimitControlPlane('/api/v1/admin/rate-limit/toggle')).toBe(true);
  });

  it('nhận diện path không có prefix API', () => {
    expect(isRateLimitControlPlane('/admin/rate-limit/config')).toBe(true);
    expect(isRateLimitControlPlane('/admin/rate-limit/toggle')).toBe(true);
  });

  it('miễn trừ /auth/csrf — dependency bắt buộc của PATCH toggle', () => {
    // Nếu endpoint cấp CSRF token bị limiter chặn thì admin không lấy được
    // token → PATCH toggle trả 403 → deadlock thứ 2.
    expect(isRateLimitControlPlane('/api/v1/auth/csrf')).toBe(true);
    expect(isRateLimitControlPlane('/auth/csrf')).toBe(true);
  });

  it('bỏ qua query string', () => {
    expect(
      isRateLimitControlPlane('/api/v1/admin/rate-limit/config?foo=1&bar=2'),
    ).toBe(true);
  });

  it('trả false cho route thường', () => {
    expect(isRateLimitControlPlane('/api/v1/health')).toBe(false);
    expect(isRateLimitControlPlane('/api/v1/auth/login')).toBe(false);
    expect(isRateLimitControlPlane('/api/v1/auth/refresh')).toBe(false);
    expect(isRateLimitControlPlane('/api/v1/clients')).toBe(false);
    expect(isRateLimitControlPlane('/api/v1/admin/users')).toBe(false);
  });

  it('trả false cho route chỉ giống tiền tố control-plane', () => {
    // Không được bypass nhầm endpoint khác cùng prefix.
    expect(isRateLimitControlPlane('/api/v1/admin/rate-limit')).toBe(false);
    expect(isRateLimitControlPlane('/api/v1/admin/rate-limit/other')).toBe(false);
    expect(isRateLimitControlPlane('/api/v1/admin/rate-limit-config')).toBe(false);
    expect(isRateLimitControlPlane('/api/v1/admin/rate-limit/toggle/extra')).toBe(
      false,
    );
  });

  it('trả false cho path rỗng hoặc lạ', () => {
    expect(isRateLimitControlPlane('')).toBe(false);
    expect(isRateLimitControlPlane('/')).toBe(false);
    expect(isRateLimitControlPlane('admin/rate-limit/config')).toBe(false);
  });
});
