import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/database/db.js';

const mocks = vi.hoisted(() => ({ read: vi.fn(), presence: vi.fn() }));
vi.mock('../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: 'client-1', role: 'client' } as NonNullable<express.Request['user']>;
    next();
  },
  roleGuard: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
    next(),
}));
vi.mock('../../src/modules/chat/domain/chatService.js', () => ({
  CHAT_CURSOR_SCOPE: 'chat',
  ChatService: class {
    assertCanRead = mocks.read;
  },
}));
vi.mock('../../src/modules/chat/infrastructure/presenceStore.js', () => ({
  getPresence: mocks.presence,
}));
import { createChatRouter } from '../../src/modules/chat/presentation/chat.routes.js';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue({
    thread: { clientId: 'client-1', counselorId: 'therapist-1', supervisorId: 'supervisor-1' },
  });
  mocks.presence.mockResolvedValue({ online: true, lastSeenAt: null });
});

function app() {
  const server = express();
  server.use(createChatRouter({} as Db));
  server.use(
    (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.sendStatus(500);
    },
  );
  return server;
}

describe('thread presence REST degradation', () => {
  it('keeps other peers available when one Redis presence query fails', async () => {
    mocks.presence.mockRejectedValueOnce(new Error('REDIS_UNAVAILABLE'));
    const response = await request(app()).get('/threads/thread-1/presence');
    expect(response.status).toBe(200);
    expect(response.body.peers).toEqual([
      { userId: 'therapist-1', role: 'counselor', online: false, lastSeenAt: null },
      { userId: 'supervisor-1', role: 'supervisor', online: true, lastSeenAt: null },
    ]);
    expect(mocks.read).toHaveBeenCalledWith('thread-1', 'client-1', 'client');
    expect(mocks.presence).not.toHaveBeenCalledWith('client-1');
  });

  it('checks thread access before reading any presence', async () => {
    mocks.read.mockRejectedValueOnce(new Error('FORBIDDEN'));
    const response = await request(app()).get('/threads/thread-1/presence');
    expect(response.status).toBe(500);
    expect(mocks.presence).not.toHaveBeenCalled();
  });
});
