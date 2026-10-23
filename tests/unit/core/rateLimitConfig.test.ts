/**
 * Rate-limit runtime config — unit test.
 *
 * 3 ngu canh:
 * 1. REDIS_ENABLED=false (set lai trong setup) — `refreshRateLimitConfig`
 *    se load thang DB (mock qua `dataSource.query`).
 * 2. REDIS OFF → skip middleware check still works (always-disabled = false).
 * 3. REDIS ON + ioredis-mock → refresh đọc đúng key trên Redis.
 *
 * isRateLimitDisabled / setRateLimitState test doc/ghi hot cache in-memory.
 *
 * Chay: npx vitest run tests/unit/core/rateLimitConfig.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// `RATE_LIMIT_KEYS` nằm ở tầng `database/` (không phụ thuộc ORM) —
// không import từ entity vì module đã migrate sang Drizzle không được
// kéo theo `typeorm`. Xem `src/database/rateLimitKeys.ts`.
import { RATE_LIMIT_KEYS } from '../../../src/database/rateLimitKeys.js';

// Mock `getRedis` trước khi import module chính.
// Generic `Promise<string | null>` chốt kiểu trả về — nếu để `vi.fn()`
// không generic, mọi call site đều là `any` và ESLint flag
// `no-unsafe-return`.
const mockRedisGet = vi.fn<(key: string) => Promise<string | null>>();
const mockRedisSetEx = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock('../../../src/core/cache/redisClient.js', () => ({
  getRedis: vi.fn(() =>
    Promise.resolve({
      get: mockRedisGet,
      set: (...args: unknown[]) => mockRedisSetEx(...args),
      status: 'ready',
    }),
  ),
  closeRedis: vi.fn(() => Promise.resolve()),
  waitUntilRedisConnected: vi.fn(() => Promise.resolve()),
}));

import {
  getAllRateLimitStates,
  isRateLimitDisabled,
  refreshRateLimitConfig,
  resetRateLimitHotCache,
  setRateLimitState,
} from '../../../src/core/http/rateLimitConfig.js';

describe('rateLimitConfig — hot cache (in-memory)', () => {
  beforeEach(() => {
    resetRateLimitHotCache();
  });
  afterEach(() => {
    resetRateLimitHotCache();
  });

  it('isRateLimitDisabled trả false khi cache rỗng (mặc định enabled)', () => {
    for (const k of RATE_LIMIT_KEYS) {
      expect(isRateLimitDisabled(k)).toBe(false);
    }
  });

  it('setRateLimitState(isDisabled=true) → isRateLimitDisabled trả true', () => {
    setRateLimitState('general', { isDisabled: true, expiresAt: null });
    expect(isRateLimitDisabled('general')).toBe(true);
    expect(isRateLimitDisabled('auth')).toBe(false); // key khác không bị ảnh hưởng
  });

  it('3 key độc lập — set 1, 2 còn lại không bị ảnh hưởng', () => {
    setRateLimitState('auth', { isDisabled: true, expiresAt: null });
    expect(isRateLimitDisabled('general')).toBe(false);
    expect(isRateLimitDisabled('auth')).toBe(true);
    expect(isRateLimitDisabled('clinical')).toBe(false);
  });

  it('expiresAt đã qua → trả false (auto re-enabled)', () => {
    setRateLimitState('clinical', {
      isDisabled: true,
      expiresAt: Date.now() - 1_000, // 1 giay truoc
    });
    expect(isRateLimitDisabled('clinical')).toBe(false);
  });

  it('expiresAt chưa qua → trả true', () => {
    setRateLimitState('general', {
      isDisabled: true,
      expiresAt: Date.now() + 60_000, // 1 phut sau
    });
    expect(isRateLimitDisabled('general')).toBe(true);
  });

  it('expiresAt=null → trả true (không có auto re-enable)', () => {
    setRateLimitState('auth', { isDisabled: true, expiresAt: null });
    expect(isRateLimitDisabled('auth')).toBe(true);
  });

  it('setRateLimitState(isDisabled=false) → clear → isRateLimitDisabled trả false', () => {
    setRateLimitState('general', { isDisabled: true, expiresAt: null });
    setRateLimitState('general', { isDisabled: false, expiresAt: null });
    expect(isRateLimitDisabled('general')).toBe(false);
  });

  it('getAllRateLimitStates trả snapshot cho 3 key', () => {
    setRateLimitState('general', { isDisabled: true, expiresAt: null });
    const states = getAllRateLimitStates();
    expect(states).toHaveLength(3);
    const general = states.find((s) => s.key === 'general');
    expect(general?.isDisabled).toBe(true);
  });
});

describe('rateLimitConfig — refresh (Redis cache layer)', () => {
  beforeEach(() => {
    resetRateLimitHotCache();
    mockRedisGet.mockReset();
    mockRedisSetEx.mockReset();
  });
  afterEach(() => {
    resetRateLimitHotCache();
  });

  it('refresh đọc đúng key trên Redis cho 3 limiter', async () => {
    // Mock Redis trả payload disabled cho `general`, còn lại enabled.
    mockRedisGet.mockImplementation((key: string) => {
      if (key === 'ratelimit:config:general') {
        return Promise.resolve(
          JSON.stringify({ isDisabled: true, expiresAt: null, reason: 'incident' }),
        );
      }
      if (key === 'ratelimit:config:auth') {
        return Promise.resolve(JSON.stringify({ isDisabled: false, expiresAt: null }));
      }
      if (key === 'ratelimit:config:clinical') {
        return Promise.resolve(
          JSON.stringify({ isDisabled: true, expiresAt: Date.now() + 60_000 }),
        );
      }
      return Promise.resolve(null);
    });

    await refreshRateLimitConfig();

    // Verify Redis đã bị query đúng 3 key.
    const queriedKeys = mockRedisGet.mock.calls.map((c) => c[0]);
    expect(queriedKeys).toContain('ratelimit:config:general');
    expect(queriedKeys).toContain('ratelimit:config:auth');
    expect(queriedKeys).toContain('ratelimit:config:clinical');

    expect(isRateLimitDisabled('general')).toBe(true);
    expect(isRateLimitDisabled('auth')).toBe(false);
    expect(isRateLimitDisabled('clinical')).toBe(true);
  });

  it('refresh không throw khi Redis trả null (miss), fallback giữ state enabled', async () => {
    mockRedisGet.mockResolvedValue(null); // Redis miss toan bo
    await expect(refreshRateLimitConfig()).resolves.toBeUndefined();
    expect(isRateLimitDisabled('general')).toBe(false);
  });
});
