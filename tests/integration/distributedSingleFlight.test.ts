import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { distributedSingleFlight } from '../../src/core/cache/distributedSingleFlight.js';
import {
  getCoordinationRedis,
  closeCoordinationRedis,
} from '../../src/core/cache/coordinationRedis.js';

afterAll(closeCoordinationRedis);

describe('distributed AI single flight with real Redis', () => {
  it('shares one computation between 20 independent callers', async () => {
    const resource = `verification-${randomUUID()}`;
    const redis = await getCoordinationRedis();
    const resultKey = `verification:result:${randomUUID()}`;
    let calls = 0;
    try {
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          distributedSingleFlight(resource, {
            read: async () => (await redis.get(resultKey)) ?? undefined,
            work: async (assertOwned) => {
              calls++;
              await delay(100);
              await assertOwned();
              await redis.set(resultKey, 'validated-output', 'EX', 30);
              return 'validated-output';
            },
            pollMs: 10,
          }),
        ),
      );
      expect(calls).toBe(1);
      expect(results).toEqual(Array(20).fill('validated-output'));
    } finally {
      await redis.del(resultKey);
    }
  });

  it('renews a lease while work runs longer than its initial expiry', async () => {
    let value: string | undefined;
    let calls = 0;
    const resource = randomUUID();
    const run = () =>
      distributedSingleFlight(resource, {
        leaseMs: 150,
        pollMs: 10,
        read: () => Promise.resolve(value),
        work: async (owned) => {
          calls++;
          await delay(500);
          await owned();
          value = 'done';
          return value;
        },
      });
    const first = run();
    await delay(200);
    expect(await Promise.all([first, run()])).toEqual(['done', 'done']);
    expect(calls).toBe(1);
  });

  it('rejects a lost lease and never deletes a successor token', async () => {
    const redis = await getCoordinationRedis();
    const resource = randomUUID();
    const key = `v1:singleflight:${createHash('sha256').update(resource).digest('hex')}`;
    try {
      await expect(
        distributedSingleFlight(resource, {
          read: () => Promise.resolve(undefined),
          work: async (owned) => {
            await redis.set(key, 'successor', 'PX', 5000);
            await owned();
            return 'invalid';
          },
        }),
      ).rejects.toThrow('AI_SINGLE_FLIGHT_LEASE_LOST');
      expect(await redis.get(key)).toBe('successor');
    } finally {
      await redis.del(key);
    }
  });

  it('bounds waiting and recovers an expired owner lease', async () => {
    const redis = await getCoordinationRedis();
    const resource = randomUUID();
    const key = `v1:singleflight:${createHash('sha256').update(resource).digest('hex')}`;
    try {
      await redis.set(key, 'dead-owner', 'PX', 300);
      await expect(
        distributedSingleFlight(resource, {
          read: () => Promise.resolve(undefined),
          work: () => Promise.resolve('done'),
          waitMs: 30,
          pollMs: 10,
        }),
      ).rejects.toThrow('AI_SINGLE_FLIGHT_TIMEOUT');
      expect(
        await distributedSingleFlight(resource, {
          read: () => Promise.resolve(undefined),
          work: () => Promise.resolve('recovered'),
          waitMs: 2000,
          pollMs: 10,
        }),
      ).toBe('recovered');
    } finally {
      await redis.del(key);
    }
  });
});
