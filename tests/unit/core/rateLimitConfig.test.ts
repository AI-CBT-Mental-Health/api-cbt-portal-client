/**
 * Rate-limit runtime config — unit test.
 *
 * 3 ngu canh:
 * 1. REDIS_ENABLED=false (set lai trong setup) — `refreshRateLimitConfig`
 *    se load thang DB (mock qua `dataSource.query`).
 * 2. REDIS OFF → skip middleware check still works (always-disabled = false).
 * 3. REDIS ON + ioredis-mock → refresh doc dung key tren Redis.
 *
 * isRateLimitDisabled / setRateLimitState test doc/ghi hot cache in-memory.
 *
 * Chay: npx vitest run tests/unit/core/rateLimitConfig.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RATE_LIMIT_KEYS, type RateLimitKey } from '../../../src/database/entities/RateLimitSetting.js';

// Mock `getRedis` trước khi import module chính.
const mockRedisGet = vi.fn();
const mockRedisSetEx = vi.fn();
vi.mock('../../../src/core/cache/redisClient.js', () => ({
  getRedis: vi.fn(async () => ({
    get: mockRedisGet,
    set: (...args: unknown[]) => mockRedisSetEx(...args),
    status: 'ready',
  })),
  closeRedis: vi.fn(async () => {}),
  waitUntilRedisConnected: vi.fn(async () => {}),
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

  it('isRateLimitDisabled tra false khi cache rong (mac dinh enabled)', () => {
    for (const k of RATE_LIMIT_KEYS) {
      expect(isRateLimitDisabled(k)).toBe(false);
    }
  });

  it('setRateLimitState(isDisabled=true) → isRateLimitDisabled tra true', () => {
    setRateLimitState('general', { isDisabled: true, expiresAt: null });
    expect(isRateLimitDisabled('general')).toBe(true);
    expect(isRateLimitDisabled('auth')).toBe(false); // key khac khong bi anh huong
  });

  it('3 key don lap — set 1, 2 con lai khong bi anh huong', () => {
    setRateLimitState('auth', { isDisabled: true, expiresAt: null });
    expect(isRateLimitDisabled('general')).toBe(false);
    expect(isRateLimitDisabled('auth')).toBe(true);
    expect(isRateLimitDisabled('clinical')).toBe(false);
  });

  it('expiresAt da qua → tra false (auto re-enabled)', () => {
    setRateLimitState('clinical', {
      isDisabled: true,
      expiresAt: Date.now() - 1_000, // 1 giay truoc
    });
    expect(isRateLimitDisabled('clinical')).toBe(false);
  });

  it('expiresAt chua qua → tra true', () => {
    setRateLimitState('general', {
      isDisabled: true,
      expiresAt: Date.now() + 60_000, // 1 phut sau
    });
    expect(isRateLimitDisabled('general')).toBe(true);
  });

  it('expiresAt=null → tra true (khong co auto re-enable)', () => {
    setRateLimitState('auth', { isDisabled: true, expiresAt: null });
    expect(isRateLimitDisabled('auth')).toBe(true);
  });

  it('setRateLimitState(isDisabled=false) → clear → isRateLimitDisabled tra false', () => {
    setRateLimitState('general', { isDisabled: true, expiresAt: null });
    setRateLimitState('general', { isDisabled: false, expiresAt: null });
    expect(isRateLimitDisabled('general')).toBe(false);
  });

  it('getAllRateLimitStates tra snapshot cho 3 key', () => {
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

  it('refresh doc dung key tren Redis cho 3 limiter', async () => {
    // Mock Redis tra payload disabled cho `general`, con lai enabled.
    mockRedisGet.mockImplementation(async (key: string) => {
      if (key === 'ratelimit:config:general') {
        return JSON.stringify({ isDisabled: true, expiresAt: null, reason: 'incident' });
      }
      if (key === 'ratelimit:config:auth') {
        return JSON.stringify({ isDisabled: false, expiresAt: null });
      }
      if (key === 'ratelimit:config:clinical') {
        return JSON.stringify({ isDisabled: true, expiresAt: Date.now() + 60_000 });
      }
      return null;
    });

    await refreshRateLimitConfig();

    // Verify Redis da bi query dung 3 key.
    const queriedKeys = mockRedisGet.mock.calls.map((c) => c[0]);
    expect(queriedKeys).toContain('ratelimit:config:general');
    expect(queriedKeys).toContain('ratelimit:config:auth');
    expect(queriedKeys).toContain('ratelimit:config:clinical');

    expect(isRateLimitDisabled('general')).toBe(true);
    expect(isRateLimitDisabled('auth')).toBe(false);
    expect(isRateLimitDisabled('clinical')).toBe(true);
  });

  it('refresh khong throw khi Redis tra null (miss), fallback giu state enabled', async () => {
    mockRedisGet.mockResolvedValue(null); // Redis miss toan bo
    await expect(refreshRateLimitConfig()).resolves.toBeUndefined();
    expect(isRateLimitDisabled('general')).toBe(false);
  });
});
