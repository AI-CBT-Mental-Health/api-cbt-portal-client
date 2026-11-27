import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { Db } from '../../src/database/db.js';
import type { ChatService } from '../../src/modules/chat/domain/chatService.js';

const mocks = vi.hoisted(() => ({
  connection: null as null | ((socket: unknown) => void),
  online: vi.fn(),
  offline: vi.fn(),
  presence: vi.fn(),
  emit: vi.fn(),
}));
vi.mock('socket.io', () => ({
  Server: class {
    use = vi.fn();
    on(event: string, handler: (socket: unknown) => void) {
      if (event === 'connection') mocks.connection = handler;
    }
    to() {
      return { emit: mocks.emit };
    }
  },
}));
vi.mock('../../src/modules/chat/infrastructure/presenceStore.js', () => ({
  markOnline: mocks.online,
  markOffline: mocks.offline,
  getPresence: mocks.presence,
  PRESENCE_HEARTBEAT_MS: 30_000,
}));
vi.mock('../../src/modules/chat/infrastructure/chatRateLimit.js', () => ({
  chatRateLimitMiddleware: vi.fn(),
}));
vi.mock('../../src/modules/crypto/domain/cryptoKeyService.js', () => ({
  CryptoKeyService: class {},
}));
vi.mock('../../src/modules/crypto/application/messageKeyService.js', () => ({
  MessageKeyService: class {},
}));
vi.mock('../../src/modules/session-room/application/sessionCallService.js', () => ({
  trackSessionCall: vi.fn(),
}));
vi.mock('../../src/modules/chat/infrastructure/chatMessageSend.js', () => ({
  handleMessageSend: vi.fn(),
  serializeMessage: vi.fn(),
}));
import { createChatSocket } from '../../src/modules/chat/infrastructure/chatSocket.js';

function connect() {
  const handlers = new Map<string, (...args: never[]) => unknown>();
  const socket = {
    id: 'socket-one',
    data: { userId: 'u1', role: 'client', joinedThreadIds: [] as string[] },
    join: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn(),
    on: (event: string, handler: (...args: never[]) => unknown) => handlers.set(event, handler),
  };
  createChatSocket({
    httpServer: {} as Server,
    db: {} as Db,
    corsOrigins: [],
    chatService: {
      assertCanRead: vi
        .fn()
        .mockResolvedValue({ thread: { clientAlias: 'Alias', kind: 'direct' }, access: 'member' }),
    } as unknown as ChatService,
  });
  mocks.connection!(socket);
  return {
    socket,
    handlers,
    join: () => handlers.get('thread:join')!({ threadId: 't1' } as never),
    disconnect: () => handlers.get('disconnect')!('transport close' as never),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.online.mockResolvedValue(undefined);
  mocks.offline.mockResolvedValue(undefined);
  mocks.presence.mockResolvedValue({ online: true, lastSeenAt: '2026-11-27T12:00:00.000Z' });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('socket presence lifecycle', () => {
  it('registers and refreshes the exact socket, then stops its heartbeat on disconnect', async () => {
    const client = connect();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.online).toHaveBeenCalledTimes(2);
    expect(mocks.online).toHaveBeenLastCalledWith('u1', 'socket-one');
    client.disconnect();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(mocks.offline).toHaveBeenCalledWith('u1', 'socket-one');
    expect(mocks.online).toHaveBeenCalledTimes(2);
  });
  it('awaits the shared snapshot before broadcasting to an authorized thread', async () => {
    const client = connect();
    await client.join();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.emit).toHaveBeenCalledWith('presence:update', {
      userId: 'u1',
      online: true,
      lastSeenAt: '2026-11-27T12:00:00.000Z',
    });
  });
  it('does not resurrect presence when an in-flight heartbeat finishes after disconnect', async () => {
    let complete!: () => void;
    mocks.online.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
    );
    const client = connect();
    await Promise.resolve();
    await Promise.resolve();
    client.disconnect();
    complete();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.offline).toHaveBeenCalledWith('u1', 'socket-one');
    expect(mocks.online).toHaveBeenCalledOnce();
    expect(mocks.offline.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.online.mock.invocationCallOrder[0]!,
    );
  });
  it('handles failed shared presence reads without emitting a fabricated snapshot', async () => {
    mocks.presence.mockRejectedValue(new Error('REDIS_UNAVAILABLE'));
    const client = connect();
    await client.join();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.emit).not.toHaveBeenCalled();
  });
});
