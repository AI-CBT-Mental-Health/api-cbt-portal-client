/**
 * Limiter gate + chat token bucket — mặc định TẮT.
 *
 * Chạy: npx vitest run tests/unit/core/rateLimitDefaultOff.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io';

vi.mock('../../../src/core/cache/redisClient.js', () => ({
  getRedis: vi.fn(() => Promise.resolve(null)),
  closeRedis: vi.fn(() => Promise.resolve()),
  waitUntilRedisConnected: vi.fn(() => Promise.resolve()),
}));

import {
  resetRateLimitHotCache,
  setRateLimitState,
} from '../../../src/core/http/rateLimitConfig.js';
import { shouldSkipLimiter } from '../../../src/core/http/rateLimit.js';
import {
  chatRateLimitMiddleware,
  consumeChatToken,
  resetAllBuckets,
} from '../../../src/modules/chat/infrastructure/chatRateLimit.js';

const ON = { isEnabled: true, expiresAt: null };

describe('shouldSkipLimiter', () => {
  beforeEach(() => resetRateLimitHotCache());
  afterEach(() => resetRateLimitHotCache());

  it('mặc định: bỏ qua cả 3 limiter Express', () => {
    expect(shouldSkipLimiter('general', '/api/v1/clients')).toBe(true);
    expect(shouldSkipLimiter('auth', '/api/v1/auth/login')).toBe(true);
    expect(shouldSkipLimiter('clinical', '/api/v1/quizzes')).toBe(true);
  });

  it('admin bật auth → auth không bị bỏ qua, key khác vẫn bỏ qua', () => {
    setRateLimitState('auth', ON);
    expect(shouldSkipLimiter('auth', '/api/v1/auth/login')).toBe(false);
    expect(shouldSkipLimiter('general', '/api/v1/auth/login')).toBe(true);
  });

  it('general bật: route thường bị đếm, control-plane vẫn được miễn', () => {
    setRateLimitState('general', ON);
    expect(shouldSkipLimiter('general', '/api/v1/clients')).toBe(false);
    expect(shouldSkipLimiter('general', '/api/v1/admin/rate-limit/toggle')).toBe(true);
    expect(shouldSkipLimiter('general', '/api/v1/auth/csrf')).toBe(true);
  });

  it('hết hạn → quay lại bỏ qua', () => {
    setRateLimitState('auth', { isEnabled: true, expiresAt: Date.now() - 1 });
    expect(shouldSkipLimiter('auth', '/api/v1/auth/login')).toBe(true);
  });
});

describe('chat token bucket', () => {
  beforeEach(() => {
    resetRateLimitHotCache();
    resetAllBuckets();
  });
  afterEach(() => {
    resetRateLimitHotCache();
    resetAllBuckets();
  });

  const fakeSocket = (userId?: string): Socket =>
    ({ data: userId ? { userId } : {} }) as unknown as Socket;

  it('consumeChatToken: 30 lần đầu OK, lần 31 bị chặn, hồi token theo thời gian', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 30; i += 1) {
      expect(consumeChatToken('u1', t0)).toBe(true);
    }
    expect(consumeChatToken('u1', t0)).toBe(false);
    expect(consumeChatToken('u1', t0 + 2_000)).toBe(true); // 0.5 token/s → 1 token sau 2s
  });

  it('mặc định TẮT: gửi 100 lần vẫn không bị chặn', () => {
    for (let i = 0; i < 100; i += 1) {
      const next = vi.fn();
      chatRateLimitMiddleware(fakeSocket('u1'), next);
      expect(next).toHaveBeenCalledWith();
    }
  });

  it('admin bật chat → vượt 30 bị chặn với rate_limited', () => {
    setRateLimitState('chat', ON);
    let blocked: Error | undefined;
    for (let i = 0; i < 31; i += 1) {
      const next = vi.fn();
      chatRateLimitMiddleware(fakeSocket('u2'), next);
      const arg = next.mock.calls[0]?.[0] as Error | undefined;
      if (arg) blocked = arg;
    }
    expect(blocked?.message).toBe('rate_limited');
  });

  it('thiếu userId vẫn báo lỗi dù limiter tắt', () => {
    const next = vi.fn();
    chatRateLimitMiddleware(fakeSocket(), next);
    expect((next.mock.calls[0]?.[0] as Error).message).toBe('No userId on socket');
  });
});
