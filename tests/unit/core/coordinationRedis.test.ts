import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  clients: [] as Array<{
    connect: ReturnType<typeof vi.fn>;
    quit: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }>,
  urls: [] as string[],
  cache: vi.fn(),
  env: {
    REDIS_COORDINATION_URL: 'redis://coordination:6379',
    REDIS_COORDINATION_PORT: undefined as number | undefined,
    REDIS_URL: 'redis://cache:6379',
  },
}));
vi.mock('../../../src/config/env.js', () => ({ env: mocks.env, isTest: true }));
vi.mock('../../../src/core/cache/redisClient.js', () => ({ getRedis: mocks.cache }));
vi.mock('ioredis', () => ({
  Redis: class {
    connect = vi.fn(() => Promise.resolve());
    quit = vi.fn(() => Promise.resolve());
    disconnect = vi.fn();
    on = vi.fn();
    constructor(url: string) {
      mocks.urls.push(url);
      mocks.clients.push(this);
    }
  },
}));
import {
  getCoordinationRedis,
  closeCoordinationRedis,
} from '../../../src/core/cache/coordinationRedis.js';
beforeEach(async () => {
  await closeCoordinationRedis();
  vi.clearAllMocks();
  mocks.urls.length = 0;
  mocks.clients.length = 0;
});
describe('dedicated coordination Redis', () => {
  it('uses a dedicated connection instead of the evictable cache', async () => {
    const [first, second] = await Promise.all([getCoordinationRedis(), getCoordinationRedis()]);
    expect(first).toBe(second);
    expect(mocks.urls).toEqual(['redis://coordination:6379']);
    expect(mocks.cache).not.toHaveBeenCalled();
    await closeCoordinationRedis();
    expect(mocks.clients[0]?.quit).toHaveBeenCalledOnce();
  });
  it('fails explicitly when coordination has no configured endpoint', async () => {
    const original = mocks.env.REDIS_COORDINATION_URL;
    mocks.env.REDIS_COORDINATION_URL = '';
    mocks.env.REDIS_COORDINATION_PORT = undefined;
    try {
      await expect(getCoordinationRedis()).rejects.toThrow('REDIS_COORDINATION_NOT_CONFIGURED');
    } finally {
      mocks.env.REDIS_COORDINATION_URL = original;
      mocks.env.REDIS_COORDINATION_PORT = 6381;
    }
  });
});
