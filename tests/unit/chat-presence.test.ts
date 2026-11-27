import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ eval: vi.fn(), connect: vi.fn() }));
vi.mock('../../src/core/cache/coordinationRedis.js', () => ({
  getCoordinationRedis: mocks.connect,
}));
import {
  getPresence,
  markOffline,
  markOnline,
} from '../../src/modules/chat/infrastructure/presenceStore.js';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.connect.mockResolvedValue({ eval: mocks.eval });
  mocks.eval.mockResolvedValue([1, String(Date.parse('2026-11-27T12:00:00.000Z'))]);
});

describe('distributed socket presence', () => {
  it('writes a socket-specific heartbeat with a bounded TTL', async () => {
    await markOnline('u1', 'socket-one');
    expect(mocks.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('TIME')"),
      2,
      'v1:presence:{u1}:sockets',
      'v1:presence:{u1}:last-seen',
      'online',
      'socket-one',
      '90000',
      '604800000',
    );
  });
  it('removes only the disconnected socket, keeping other tabs online', async () => {
    await markOffline('u1', 'socket-one');
    expect(mocks.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('ZREM', KEYS[1], ARGV[2])"),
      2,
      'v1:presence:{u1}:sockets',
      'v1:presence:{u1}:last-seen',
      'offline',
      'socket-one',
      '90000',
      '604800000',
    );
  });
  it('returns a shared snapshot with a valid last-seen timestamp', async () => {
    await expect(getPresence('u1')).resolves.toEqual({
      online: true,
      lastSeenAt: '2026-11-27T12:00:00.000Z',
    });
  });
  it('reports a never-seen user offline', async () => {
    mocks.eval.mockResolvedValue([0, '']);
    await expect(getPresence('u1')).resolves.toEqual({ online: false, lastSeenAt: null });
  });
  it('propagates coordination failure instead of returning a misleading local snapshot', async () => {
    mocks.connect.mockRejectedValue(new Error('REDIS_UNAVAILABLE'));
    await expect(getPresence('u1')).rejects.toThrow('REDIS_UNAVAILABLE');
  });
  it.each(['', 'u{injected}', 'u:other', 'u\nother'])(
    'rejects an invalid identity %j before Redis',
    async (id) => {
      await expect(getPresence(id)).rejects.toThrow('INVALID_PRESENCE_ID');
      expect(mocks.connect).not.toHaveBeenCalled();
    },
  );
});
