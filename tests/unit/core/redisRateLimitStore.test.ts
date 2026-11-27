import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Options } from 'express-rate-limit';
const redis = vi.hoisted(() => ({ status: 'ready', eval: vi.fn(), del: vi.fn() }));
vi.mock('../../../src/core/cache/coordinationRedis.js', () => ({
  getCoordinationRedis: () => Promise.resolve(redis),
}));
import { RedisRateLimitStore } from '../../../src/core/http/redisRateLimitStore.js';

beforeEach(() => {
  vi.clearAllMocks();
  redis.status = 'ready';
});
describe('shared HTTP rate limit store', () => {
  it('increments atomically with expiration and hashes personal identifiers', async () => {
    redis.eval.mockResolvedValue([2, 59000]);
    const store = new RedisRateLimitStore('auth');
    store.init({ windowMs: 60000 } as Options);
    const result = await store.increment('192.0.2.1');
    expect(result.totalHits).toBe(2);
    expect(result.resetTime.getTime()).toBeGreaterThan(Date.now() + 58000);
    expect(redis.eval.mock.calls[0]?.[0]).toContain('PEXPIRE');
    expect(redis.eval.mock.calls[0]?.[2]).toMatch(/^v1:quota:auth:/);
    expect(redis.eval.mock.calls[0]?.[2]).not.toContain('192.0.2.1');
    expect(redis.eval.mock.calls[0]?.[3]).toBe(60000);
  });
  it('shares a namespace across instances and isolates limiter types', async () => {
    redis.eval.mockResolvedValue([1, 1000]);
    await new RedisRateLimitStore('general').increment('user');
    await new RedisRateLimitStore('general').increment('user');
    await new RedisRateLimitStore('auth').increment('user');
    expect(redis.eval.mock.calls[0]?.[2]).toBe(redis.eval.mock.calls[1]?.[2]);
    expect(redis.eval.mock.calls[0]?.[2]).not.toBe(redis.eval.mock.calls[2]?.[2]);
  });
  it('fails explicitly when coordination is unavailable', async () => {
    redis.status = 'reconnecting';
    await expect(new RedisRateLimitStore('auth').increment('user')).rejects.toThrow(
      'RATE_LIMIT_COORDINATION_UNAVAILABLE',
    );
    expect(redis.eval).not.toHaveBeenCalled();
  });
  it('decrements without creating negative counters and resets only one key', async () => {
    const store = new RedisRateLimitStore('auth');
    await store.decrement('user');
    expect(redis.eval.mock.calls[0]?.[0]).toContain('DECR');
    await store.resetKey('user');
    expect(redis.del).toHaveBeenCalledWith(redis.eval.mock.calls[0]?.[2]);
  });
});
