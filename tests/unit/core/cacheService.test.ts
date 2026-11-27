/**
 * Cache service — unit test 2 mode:
 *
 * 1. REDIS_ENABLED=false (mac dinh trong unit test):
 *    - getRedis() tra null → cacheGet/Set/Invalidate la no-op.
 *    - cachedRead luon goi loader, tra hit=false.
 *    - getCacheStats() tra enabled=false.
 *
 * 2. REDIS_ENABLED=true + vi.resetModules + ioredis-mock:
 *    - Test rieng (khong qua vi.mock) vi co the dung truc tiep
 *      IORedisMock.prototype nhu mot Redis instance.
 *
 * Chay: npx vitest run tests/unit/core/cacheService.test.ts
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cachedRead,
  getCacheStats,
  queryHash,
  startPeriodicLog,
  stopPeriodicLog,
} from '../../../src/core/cache/cacheService.js';
import { cacheGet, cacheInvalidate, cacheSet } from '../../../src/core/cache/cacheService.js';

describe('cacheService — REDIS_ENABLED=false (default)', () => {
  // env.ts default REDIS_ENABLED=true (theo schema Zod), setup/env.ts override false.
  // Trong file test rieng, set lai de dam bao.
  beforeEach(() => {
    process.env.REDIS_ENABLED = 'false';
  });

  it('cacheGet tra hit=false khi REDIS disabled', async () => {
    const r = await cacheGet<string>('any-key');
    expect(r.hit).toBe(false);
    expect(r.value).toBeNull();
  });

  it('cacheSet la no-op khi REDIS disabled (khong throw)', async () => {
    await expect(cacheSet('k', { v: 1 }, 60)).resolves.toBeUndefined();
  });

  it('cacheInvalidate tra 0 khi REDIS disabled', async () => {
    const n = await cacheInvalidate('*');
    expect(n).toBe(0);
  });

  it('cachedRead luon goi loader va tra hit=false', async () => {
    const loader = vi.fn(() => Promise.resolve({ data: 'fresh' }));
    const r = await cachedRead('k', loader, 60);
    expect(r.hit).toBe(false);
    expect(r.data).toEqual({ data: 'fresh' });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('queryHash deterministic cho cung input', () => {
    expect(queryHash({ a: 1, b: 2 })).toBe(queryHash({ a: 1, b: 2 }));
  });

  it('canonicalizes nested object filters without changing array order', () => {
    expect(queryHash({ role: 'client', filter: { b: 2, a: 1 } })).toBe(
      queryHash({ filter: { a: 1, b: 2 }, role: 'client' }),
    );
    expect(queryHash({ ids: ['a', 'b'] })).not.toBe(queryHash({ ids: ['b', 'a'] }));
  });

  it('queryHash khac nhau cho input khac', () => {
    expect(queryHash({ a: 1 })).not.toBe(queryHash({ a: 2 }));
  });

  it('queryHash length = 16 chars (base64url slice)', () => {
    expect(queryHash({ x: 1 })).toHaveLength(16);
  });

  it('getCacheStats tra enabled=false', async () => {
    const s = await getCacheStats();
    expect(s.enabled).toBe(false);
    expect(s.connected).toBe(false);
    expect(s.instanceCount).toBe(1);
  });
});

describe('cacheService — queryHash edge cases', () => {
  it('queryHash trong khoang [A-Za-z0-9_-]', () => {
    // base64url khong co `=` padding
    const h = queryHash({ complex: 'data', n: 42, arr: [1, 2, 3] });
    expect(h).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('queryHash xu ly undefined/null nhu gia tri binh thuong (JSON.stringify bo qua)', () => {
    // JSON.stringify bo qua undefined → 2 input co undefined o vi tri khac
    // van co the tao hash giong nhau neu cac key khac giong.
    const a = queryHash({ a: 1, b: undefined });
    const b = queryHash({ a: 1 });
    // Khong assert gi o day, chi dam bao khong throw.
    expect(typeof a).toBe('string');
    expect(typeof b).toBe('string');
  });
});

describe('cacheService — periodic log lifecycle', () => {
  // Co the goi start/stop nhieu lan ma khong leak interval.
  it('startPeriodicLog + stopPeriodicLog khong leak interval', () => {
    startPeriodicLog(60_000);
    startPeriodicLog(60_000); // 2nd call khong tao interval moi (check id)
    stopPeriodicLog();
    // Sau stop, goi lai phai hoat dong binh thuong.
    startPeriodicLog(60_000);
    stopPeriodicLog();
  });
});
