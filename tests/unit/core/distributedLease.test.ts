import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redis: { set: vi.fn(), eval: vi.fn() },
  connect: vi.fn(),
}));
vi.mock('../../../src/core/cache/coordinationRedis.js', () => ({
  getCoordinationRedis: mocks.connect,
}));
import { withDistributedLease } from '../../../src/core/cache/distributedLease.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.connect.mockResolvedValue(mocks.redis);
  mocks.redis.set.mockResolvedValue('OK');
  mocks.redis.eval.mockResolvedValue(1);
});
afterEach(() => vi.useRealTimers());

describe('distributed cron lease', () => {
  it('skips a tick when another instance owns the lease', async () => {
    mocks.redis.set.mockResolvedValue(null);
    const work = vi.fn();
    expect(await withDistributedLease('reminders', 30_000, work)).toBe(false);
    expect(work).not.toHaveBeenCalled();
    expect(mocks.redis.eval).not.toHaveBeenCalled();
  });

  it('acquires with expiry and releases only its own token', async () => {
    const work = vi.fn(async (assertOwned: () => Promise<void>) => assertOwned());
    expect(await withDistributedLease('reminders', 30_000, work)).toBe(true);
    const [key, token] = mocks.redis.set.mock.calls[0]!;
    expect(mocks.redis.set).toHaveBeenCalledWith(key, token, 'PX', 30_000, 'NX');
    expect(key).toBe('v1:cron:lease:reminders');
    expect(token).toEqual(expect.any(String));
    const release = mocks.redis.eval.mock.calls.at(-1)!;
    expect(release[0]).toContain("redis.call('get', KEYS[1]) == ARGV[1]");
    expect(release[0]).toContain("redis.call('del', KEYS[1])");
    expect(release.slice(1)).toEqual([1, key, token]);
  });

  it('releases after work fails and preserves the work error', async () => {
    await expect(
      withDistributedLease('reminders', 30_000, () => {
        throw new Error('DISPATCH_FAILED');
      }),
    ).rejects.toThrow('DISPATCH_FAILED');
    expect(mocks.redis.eval).toHaveBeenCalledOnce();
  });

  it('does not run work when coordination Redis is unavailable', async () => {
    mocks.connect.mockRejectedValue(new Error('REDIS_UNAVAILABLE'));
    const work = vi.fn();
    await expect(withDistributedLease('reminders', 30_000, work)).rejects.toThrow(
      'REDIS_UNAVAILABLE',
    );
    expect(work).not.toHaveBeenCalled();
  });

  it('renews ownership before a side effect and rejects a lost lease', async () => {
    mocks.redis.eval.mockResolvedValueOnce(0).mockResolvedValueOnce(0);
    const send = vi.fn();
    await expect(
      withDistributedLease('reminders', 30_000, async (assertOwned) => {
        await assertOwned();
        send();
      }),
    ).rejects.toThrow('CRON_LEASE_LOST');
    expect(send).not.toHaveBeenCalled();
    expect(mocks.redis.eval.mock.calls[0]![0]).toContain("redis.call('pexpire', KEYS[1], ARGV[2])");
  });

  it('retains the work error if Redis fails during cleanup', async () => {
    mocks.redis.eval.mockRejectedValue(new Error('REDIS_DISCONNECTED'));
    await expect(
      withDistributedLease('reminders', 30_000, () => {
        throw new Error('DISPATCH_FAILED');
      }),
    ).rejects.toThrow('DISPATCH_FAILED');
  });

  it('reports cleanup failure after successful work', async () => {
    mocks.redis.eval.mockRejectedValue(new Error('RELEASE_FAILED'));
    await expect(
      withDistributedLease('reminders', 30_000, () => Promise.resolve()),
    ).rejects.toThrow('RELEASE_FAILED');
  });

  it('normalizes a non-Error rejection without hiding failure', async () => {
    await expect(
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- Verify normalization of external non-Error rejections.
      withDistributedLease('reminders', 30_000, () => Promise.reject('failure')),
    ).rejects.toThrow('CRON_WORK_FAILED');
  });

  it('rejects invalid TTLs before acquiring a lease', async () => {
    await expect(withDistributedLease('reminders', 0, vi.fn())).rejects.toThrow(
      'INVALID_LEASE_TTL',
    );
    expect(mocks.redis.set).not.toHaveBeenCalled();
  });
});
