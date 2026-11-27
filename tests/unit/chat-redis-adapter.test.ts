import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'socket.io';

const mocks = vi.hoisted(() => ({ get: vi.fn(), create: vi.fn() }));
vi.mock('../../src/core/cache/coordinationRedis.js', () => ({ getCoordinationRedis: mocks.get }));
vi.mock('@socket.io/redis-adapter', () => ({ createAdapter: mocks.create }));
import { attachChatRedisAdapter } from '../../src/modules/chat/infrastructure/chatRedisAdapter.js';

function setup() {
  const publisher = { status: 'ready', on: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
  const subscriber = {
    ...publisher,
    on: vi.fn(),
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn(),
  };
  const base = {
    duplicate: vi.fn().mockReturnValueOnce(publisher).mockReturnValueOnce(subscriber),
  };
  publisher.status = 'wait';
  subscriber.status = 'wait';
  publisher.connect.mockResolvedValue(undefined);
  mocks.get.mockResolvedValue(base);
  const io = { adapter: vi.fn() };
  return {
    publisher,
    subscriber,
    base,
    io,
    attach: () => attachChatRedisAdapter(io as unknown as Server),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockReturnValue('adapter');
});
describe('chat Redis adapter lifecycle', () => {
  it('connects dedicated clients and does not close the shared coordination client', async () => {
    const s = setup();
    const adapter = await s.attach();
    expect(s.base.duplicate).toHaveBeenCalledTimes(2);
    expect(s.publisher.connect).toHaveBeenCalledOnce();
    expect(s.subscriber.connect).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledWith(
      s.publisher,
      s.subscriber,
      expect.objectContaining({ key: 'cbt:chat:v1' }),
    );
    expect(s.io.adapter).toHaveBeenCalledWith('adapter');
    expect(adapter.enabled).toBe(true);
    adapter.close();
    adapter.close();
    expect(s.publisher.disconnect).toHaveBeenCalledOnce();
    expect(s.subscriber.disconnect).toHaveBeenCalledOnce();
  });
  it('preserves local transport if coordination is not configured', async () => {
    const s = setup();
    mocks.get.mockRejectedValue(new Error('REDIS_COORDINATION_NOT_CONFIGURED'));
    const adapter = await s.attach();
    expect(adapter.enabled).toBe(false);
    expect(s.io.adapter).not.toHaveBeenCalled();
    adapter.close();
  });
  it('cleans up both clients when a subscription connection fails', async () => {
    const s = setup();
    s.subscriber.connect.mockRejectedValue(new Error('unavailable'));
    expect((await s.attach()).enabled).toBe(false);
    expect(s.publisher.disconnect).toHaveBeenCalledOnce();
    expect(s.subscriber.disconnect).toHaveBeenCalledOnce();
    expect(s.io.adapter).not.toHaveBeenCalled();
  });
  it('cleans up clients when installing the adapter fails', async () => {
    const s = setup();
    mocks.create.mockImplementationOnce(() => {
      throw new Error('setup failed');
    });
    expect((await s.attach()).enabled).toBe(false);
    expect(s.publisher.disconnect).toHaveBeenCalledOnce();
    expect(s.subscriber.disconnect).toHaveBeenCalledOnce();
  });
});
