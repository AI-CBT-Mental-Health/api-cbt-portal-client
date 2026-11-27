import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  scan: vi.fn(),
  del: vi.fn(),
  eval: vi.fn(),
  incr: vi.fn(),
}));
vi.mock('../../../src/core/cache/redisClient.js', () => ({
  getRedis: () => Promise.resolve(mocks),
}));
import {
  cachedRead,
  cacheInvalidate,
  getCacheStats,
} from '../../../src/core/cache/cacheService.js';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(null);
  mocks.set.mockResolvedValue('OK');
  mocks.scan.mockResolvedValue(['0', []]);
  mocks.eval.mockResolvedValue(1);
  mocks.incr.mockResolvedValue(1);
});
describe('cache concurrency', () => {
  it('reads shared monthly metrics without exposing resource identifiers', async () => {
    Object.assign(mocks, {
      hgetall: vi
        .fn()
        .mockResolvedValue({ hits: '8', misses: '2', operations: '14', deletes: '1' }),
      status: 'ready',
    });
    const stats = await getCacheStats();
    expect(stats.hitCountMonth).toBe(8);
    expect(stats.missCountMonth).toBe(2);
    expect(stats.hitRate).toBe(0.8);
    expect(stats.opCountMonth).toBe(14);
    expect(stats).toMatchObject({ metricsScope: 'shared', costBasis: 'heuristic' });
  });
  it('does not expose personal cache keys in monitoring', async () => {
    mocks.get.mockResolvedValueOnce('0').mockResolvedValueOnce('"result"');
    await cachedRead('ai:assistant:private-person-id:hash', () => Promise.resolve('unused'), 60);
    expect(JSON.stringify((await getCacheStats()).topKeys)).not.toContain('private-person-id');
  });
  it('uses an atomic Redis version fence when publishing loaded data', async () => {
    await cachedRead('cross-instance:test', () => Promise.resolve('fresh'), 60);
    expect(mocks.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('GET'"),
      2,
      'v1:cache:epoch',
      'cross-instance:test',
      '0',
      expect.any(String),
      expect.any(Number),
    );
    await cacheInvalidate('cross-instance:*');
    expect(mocks.incr).toHaveBeenCalledWith('v1:cache:epoch');
  });
  it('merges concurrent loads for the same key', async () => {
    let resolve!: (value: string) => void;
    const deferred = new Promise<string>((done) => {
      resolve = done;
    });
    const loader = vi.fn(() => deferred);
    const first = cachedRead('concurrent:test', loader, 60);
    const second = cachedRead('concurrent:test', loader, 60);
    await vi.waitFor(() => expect(loader).toHaveBeenCalled());
    resolve('fresh');
    expect(await first).toEqual({ data: 'fresh', hit: false });
    expect(await second).toEqual({ data: 'fresh', hit: false });
    expect(loader).toHaveBeenCalledOnce();
  });
  it('does not repopulate cache from a loader started before invalidation', async () => {
    let resolve!: (value: string) => void;
    const loading = cachedRead(
      'version:test',
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
      60,
    );
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
    await cacheInvalidate('version:*');
    resolve('old');
    await loading;
    expect(mocks.set).not.toHaveBeenCalled();
  });
});
