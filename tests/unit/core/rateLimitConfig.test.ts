/**
 * Rate-limit runtime config — unit test.
 *
 * Nguyên tắc: MẶC ĐỊNH TẮT. Limiter chỉ chạy khi admin bật rõ ràng.
 *
 * Chạy: npx vitest run tests/unit/core/rateLimitConfig.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RATE_LIMIT_KEYS } from '../../../src/database/rateLimitKeys.js';

const mockRedisGet = vi.fn<(key: string) => Promise<string | null>>();
vi.mock('../../../src/core/cache/redisClient.js', () => ({
  getRedis: vi.fn(() => Promise.resolve({ get: mockRedisGet, status: 'ready' })),
  closeRedis: vi.fn(() => Promise.resolve()),
  waitUntilRedisConnected: vi.fn(() => Promise.resolve()),
}));

import {
  getAllRateLimitStates,
  isRateLimitEnabled,
  parseRedisState,
  refreshRateLimitConfig,
  resetRateLimitHotCache,
  setRateLimitState,
} from '../../../src/core/http/rateLimitConfig.js';

describe('rateLimitConfig — hot cache (mặc định TẮT)', () => {
  beforeEach(() => resetRateLimitHotCache());
  afterEach(() => resetRateLimitHotCache());

  it('cache rỗng → mọi limiter TẮT', () => {
    for (const k of RATE_LIMIT_KEYS) {
      expect(isRateLimitEnabled(k)).toBe(false);
    }
  });

  it('có limiter `chat` trong danh sách key', () => {
    expect(RATE_LIMIT_KEYS).toContain('chat');
  });

  it('admin bật → limiter đó BẬT, key khác vẫn TẮT', () => {
    setRateLimitState('auth', { isEnabled: true, expiresAt: null });
    expect(isRateLimitEnabled('auth')).toBe(true);
    expect(isRateLimitEnabled('general')).toBe(false);
    expect(isRateLimitEnabled('clinical')).toBe(false);
    expect(isRateLimitEnabled('chat')).toBe(false);
  });

  it('expiresAt đã qua → tự TẮT', () => {
    setRateLimitState('clinical', { isEnabled: true, expiresAt: Date.now() - 1_000 });
    expect(isRateLimitEnabled('clinical')).toBe(false);
  });

  it('expiresAt chưa qua → còn BẬT', () => {
    setRateLimitState('general', { isEnabled: true, expiresAt: Date.now() + 60_000 });
    expect(isRateLimitEnabled('general')).toBe(true);
  });

  it('expiresAt=null → BẬT đến khi admin tắt', () => {
    setRateLimitState('auth', { isEnabled: true, expiresAt: null });
    expect(isRateLimitEnabled('auth')).toBe(true);
  });

  it('admin tắt lại → TẮT', () => {
    setRateLimitState('general', { isEnabled: true, expiresAt: null });
    setRateLimitState('general', { isEnabled: false, expiresAt: null });
    expect(isRateLimitEnabled('general')).toBe(false);
  });

  it('setRateLimitState copy giá trị, không giữ tham chiếu của caller', () => {
    const state = { isEnabled: true, expiresAt: null };
    setRateLimitState('auth', state);
    state.isEnabled = false;
    expect(isRateLimitEnabled('auth')).toBe(true);
  });

  it('getAllRateLimitStates trả snapshot cho mọi key, mặc định TẮT', () => {
    setRateLimitState('general', { isEnabled: true, expiresAt: null });
    const states = getAllRateLimitStates();
    expect(states).toHaveLength(RATE_LIMIT_KEYS.length);
    expect(states.find((s) => s.key === 'general')?.isEnabled).toBe(true);
    expect(states.filter((s) => s.key !== 'general').every((s) => !s.isEnabled)).toBe(true);
  });
});

describe('parseRedisState', () => {
  it('đọc payload mới', () => {
    expect(parseRedisState('{"isEnabled":true,"expiresAt":123}')).toEqual({
      isEnabled: true,
      expiresAt: 123,
    });
  });

  it('payload kiểu cũ (isDisabled) bị bỏ qua, không thể vô tình bật limiter', () => {
    expect(parseRedisState('{"isDisabled":false,"expiresAt":null}')).toBeNull();
  });

  it('JSON hỏng hoặc không phải object → null', () => {
    expect(parseRedisState('not json')).toBeNull();
    expect(parseRedisState('null')).toBeNull();
  });
});

describe('rateLimitConfig — refresh', () => {
  beforeEach(() => {
    resetRateLimitHotCache();
    mockRedisGet.mockReset();
  });
  afterEach(() => resetRateLimitHotCache());

  it('đọc đúng key Redis cho từng limiter', async () => {
    mockRedisGet.mockImplementation((key: string) => {
      if (key === 'ratelimit:config:general') {
        return Promise.resolve(JSON.stringify({ isEnabled: true, expiresAt: null }));
      }
      if (key === 'ratelimit:config:clinical') {
        return Promise.resolve(JSON.stringify({ isEnabled: true, expiresAt: Date.now() + 60_000 }));
      }
      return Promise.resolve(null);
    });
    const loadFromDb = vi.fn(() => Promise.resolve(null));

    await refreshRateLimitConfig({ loadFromDb });

    const queried = mockRedisGet.mock.calls.map((c) => c[0]);
    for (const k of RATE_LIMIT_KEYS) {
      expect(queried).toContain(`ratelimit:config:${k}`);
    }
    expect(isRateLimitEnabled('general')).toBe(true);
    expect(isRateLimitEnabled('clinical')).toBe(true);
    expect(isRateLimitEnabled('auth')).toBe(false);
    expect(isRateLimitEnabled('chat')).toBe(false);
  });

  it('Redis miss + DB không có row → TẮT', async () => {
    mockRedisGet.mockResolvedValue(null);
    await refreshRateLimitConfig({ loadFromDb: () => Promise.resolve(null) });
    for (const k of RATE_LIMIT_KEYS) {
      expect(isRateLimitEnabled(k)).toBe(false);
    }
  });

  it('Redis miss + DB có row bật → BẬT', async () => {
    mockRedisGet.mockResolvedValue(null);
    await refreshRateLimitConfig({
      loadFromDb: (k) =>
        Promise.resolve(k === 'auth' ? { isEnabled: true, expiresAt: null } : null),
    });
    expect(isRateLimitEnabled('auth')).toBe(true);
    expect(isRateLimitEnabled('general')).toBe(false);
  });

  it('DB lỗi ở lần đầu → vẫn TẮT, không throw', async () => {
    mockRedisGet.mockResolvedValue(null);
    await expect(
      refreshRateLimitConfig({ loadFromDb: () => Promise.reject(new Error('db down')) }),
    ).resolves.toBeUndefined();
    for (const k of RATE_LIMIT_KEYS) {
      expect(isRateLimitEnabled(k)).toBe(false);
    }
  });

  it('DB lỗi sau khi admin đã bật → giữ state cũ', async () => {
    setRateLimitState('auth', { isEnabled: true, expiresAt: null });
    mockRedisGet.mockResolvedValue(null);
    await refreshRateLimitConfig({ loadFromDb: () => Promise.reject(new Error('db down')) });
    expect(isRateLimitEnabled('auth')).toBe(true);
  });
});
