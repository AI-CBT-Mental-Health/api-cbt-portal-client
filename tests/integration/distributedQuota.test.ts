import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { RedisRateLimitStore } from '../../src/core/http/redisRateLimitStore.js';
import {
  getCoordinationRedis,
  closeCoordinationRedis,
} from '../../src/core/cache/coordinationRedis.js';

afterAll(closeCoordinationRedis);
describe('real coordination Redis', () => {
  it('has persistence and noeviction, and shares atomic counters across stores', async () => {
    const redis = await getCoordinationRedis();
    expect(await redis.config('GET', 'maxmemory-policy')).toEqual([
      'maxmemory-policy',
      'noeviction',
    ]);
    expect(await redis.config('GET', 'appendonly')).toEqual(['appendonly', 'yes']);
    const first = new RedisRateLimitStore(`test-${randomUUID()}`);
    const second = new RedisRateLimitStore(first.prefix.split(':')[2]!);
    try {
      const results = await Promise.all(
        Array.from({ length: 40 }, (_, index) =>
          (index % 2 ? first : second).increment('test-user'),
        ),
      );
      expect(results.map((result) => result.totalHits).sort((a, b) => a - b)).toEqual(
        Array.from({ length: 40 }, (_, index) => index + 1),
      );
    } finally {
      await first.resetKey('test-user');
    }
  });
});
