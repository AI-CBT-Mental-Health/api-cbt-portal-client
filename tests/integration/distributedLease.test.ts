import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import {
  closeCoordinationRedis,
  getCoordinationRedis,
} from '../../src/core/cache/coordinationRedis.js';
import { withDistributedLease } from '../../src/core/cache/distributedLease.js';

afterAll(closeCoordinationRedis);

describe('distributed lease with coordination Redis', () => {
  it('serializes competing workers and releases the lease after completion', async () => {
    const name = `integration-${randomUUID()}`;
    const order: string[] = [];
    const first = withDistributedLease(name, 5_000, async (assertOwned) => {
      order.push('first-start');
      await assertOwned();
      expect(
        await withDistributedLease(name, 5_000, () => {
          order.push('second');
          return Promise.resolve();
        }),
      ).toBe(false);
      order.push('first-end');
    });
    expect(await first).toBe(true);
    expect(order).toEqual(['first-start', 'first-end']);
    expect(
      await withDistributedLease(name, 5_000, () => {
        order.push('after-release');
        return Promise.resolve();
      }),
    ).toBe(true);
    expect(order).toEqual(['first-start', 'first-end', 'after-release']);
    const redis = await getCoordinationRedis();
    expect(await redis.exists(`v1:cron:lease:${name}`)).toBe(0);
  });
});
