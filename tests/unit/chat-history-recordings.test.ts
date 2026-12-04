/**
 * GET /chat/threads/:id/messages — enrich bằng bản ghi cuộc gọi.
 *
 * Bản ghi lịch sử (`session_recordings`) phải xuất hiện trong timeline chat
 * với shape:
 *   { id, sessionId, durationSeconds, mime }
 * + `id` ổn định = `call-recording-${recording.id}`.
 *
 * RED: chưa implement.
 */
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '../../src/database/db.js';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  getMessages: vi.fn(),
  roomForThread: vi.fn(),
  recordingsForRoom: vi.fn(),
  wraps: vi.fn(),
  audit: vi.fn(),
}));

vi.mock('../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: 'client-1', role: 'client' } as NonNullable<express.Request['user']>;
    next();
  },
  roleGuard: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
    next(),
}));

vi.mock('../../src/modules/chat/domain/chatService.js', () => ({
  CHAT_CURSOR_SCOPE: 'chat/threads',
  ChatService: class {
    assertCanRead = mocks.read;
    getMessages = mocks.getMessages;
  },
}));

vi.mock('../../src/modules/crypto/application/messageKeyService.js', () => ({
  MessageKeyService: class {
    getWrapsForCaller = mocks.wraps;
    auditEscrowReads = mocks.audit;
  },
}));

vi.mock('../../src/modules/chat/infrastructure/presenceStore.js', () => ({
  getPresence: vi.fn(),
}));

vi.mock('../../src/modules/chat/domain/systemEventsStore.js', () => ({
  addSystemEvent: vi.fn(),
  getSystemEvents: vi.fn(),
}));

vi.mock('../../src/modules/intake/application/IntakeService.js', () => ({
  IntakeService: class {
    hasCompleted = vi.fn();
  },
}));

vi.mock('../../src/modules/chat/application/supervisorResolver.js', () => ({
  resolveSupervisorForClient: vi.fn(),
}));

import { createChatRouter } from '../../src/modules/chat/presentation/chat.routes.js';

function app() {
  const server = express();
  server.use(createChatRouter({} as Db));
  server.use(
    (
      err: { status?: number; statusCode?: number },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => res.sendStatus(err.statusCode || err.status || 500),
  );
  return server;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue({ thread: { id: 'thread-1' }, access: 'member' });
  mocks.getMessages.mockResolvedValue({ messages: [], nextCursor: null });
  mocks.roomForThread.mockResolvedValue(null);
  mocks.recordingsForRoom.mockResolvedValue([]);
  mocks.wraps.mockResolvedValue(new Map());
  mocks.audit.mockResolvedValue(undefined);
});

describe('chat history recordings', () => {
  it('không gắn recording khi thread không phải phòng phiên', async () => {
    const response = await request(app()).get('/threads/thread-1/messages');
    expect(response.status).toBe(200);
    expect(response.body.messages).toEqual([]);
    expect(response.body.recordings ?? []).toEqual([]);
  });

  it('trả về recording cho thread phòng phiên', async () => {
    mocks.roomForThread.mockResolvedValue({
      id: 'room-1',
      therapySessionId: 'session-1',
    });
    mocks.recordingsForRoom.mockResolvedValue([
      {
        id: 'rec-1',
        callId: 'call-1',
        durationSeconds: 120,
        mime: 'audio/webm',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
    ]);

    const response = await request(app()).get('/threads/thread-1/messages');
    expect(response.status).toBe(200);
    expect(response.body.recordings).toEqual([
      {
        id: 'call-recording-rec-1',
        sessionId: 'session-1',
        durationSeconds: 120,
        mime: 'audio/webm',
      },
    ]);
  });

  it('dedupe theo callId — giữ bản ghi dài nhất', async () => {
    mocks.roomForThread.mockResolvedValue({
      id: 'room-1',
      therapySessionId: 'session-1',
    });
    mocks.recordingsForRoom.mockResolvedValue([
      {
        id: 'rec-short',
        callId: 'call-1',
        durationSeconds: 5,
        mime: 'audio/webm',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'rec-long',
        callId: 'call-1',
        durationSeconds: 300,
        mime: 'audio/webm',
        createdAt: '2026-12-01T10:05:00.000Z',
      },
    ]);

    const response = await request(app()).get('/threads/thread-1/messages');
    expect(response.body.recordings).toHaveLength(1);
    expect(response.body.recordings[0].id).toBe('call-recording-rec-long');
    expect(response.body.recordings[0].durationSeconds).toBe(300);
  });

  it('giữ nhiều callId khác nhau', async () => {
    mocks.roomForThread.mockResolvedValue({
      id: 'room-1',
      therapySessionId: 'session-1',
    });
    mocks.recordingsForRoom.mockResolvedValue([
      {
        id: 'rec-1',
        callId: 'call-1',
        durationSeconds: 10,
        mime: 'audio/webm',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'rec-2',
        callId: 'call-2',
        durationSeconds: 20,
        mime: 'audio/ogg',
        createdAt: '2026-12-01T11:00:00.000Z',
      },
    ]);

    const response = await request(app()).get('/threads/thread-1/messages');
    expect(response.body.recordings.map((r: { id: string }) => r.id)).toEqual([
      'call-recording-rec-1',
      'call-recording-rec-2',
    ]);
  });

  it('không đụng cursor pagination — nextCursor giữ nguyên', async () => {
    mocks.getMessages.mockResolvedValue({
      messages: [
        {
          id: 'cm-1',
          threadId: 'thread-1',
          senderId: 'client-1',
          senderRole: 'client',
          body: 'xin chào',
          clientMessageId: null,
          readAt: null,
          ciphertext: null,
          nonce: null,
          senderPubkeyId: null,
          signature: null,
          createdAt: '2026-12-01T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      nextCursor: '2026-12-01T09:00:00.000Z',
    });

    const response = await request(app()).get('/threads/thread-1/messages');
    expect(response.body.nextCursor).toBe('2026-12-01T09:00:00.000Z');
    expect(response.body.messages).toHaveLength(1);
  });
});
