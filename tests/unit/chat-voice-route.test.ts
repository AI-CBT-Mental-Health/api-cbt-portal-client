import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/database/db.js';
const mocks = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn(), insert: vi.fn(), rows: vi.fn() }));
vi.mock('../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: 'user-1', role: 'client' } as NonNullable<express.Request['user']>;
    next();
  },
}));
vi.mock('../../src/core/http/rateLimit.js', () => ({
  clinicalLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../../src/modules/chat/domain/chatService.js', () => ({
  ChatService: class {
    assertCanRead = mocks.read;
    assertCanMessage = mocks.send;
  },
}));
import { chatVoiceRouter } from '../../src/modules/chat/presentation/chatVoice.routes.js';
const id = '11111111-1111-4111-8111-111111111111';
function app() {
  const db = {
    insert: () => ({ values: mocks.insert }),
    select: () => ({ from: () => ({ where: mocks.rows }) }),
  } as unknown as Db;
  const server = express();
  server.use(chatVoiceRouter(db));
  server.use(
    (
      err: { status?: number; statusCode?: number },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => res.sendStatus(err.statusCode || err.status || 403),
  );
  return server;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.send.mockResolvedValue({});
  mocks.read.mockResolvedValue({});
  mocks.insert.mockResolvedValue(undefined);
  mocks.rows.mockResolvedValue([
    { content: Buffer.from('opaque'), mime: 'application/octet-stream' },
  ]);
});
describe('private voice attachments', () => {
  it('stores opaque encrypted audio after membership validation', async () => {
    const response = await request(app())
      .post('/threads/t-1/voice')
      .attach('file', Buffer.from('encrypted-audio'), {
        filename: 'voice.bin',
        contentType: 'application/octet-stream',
      });
    expect(response.status).toBe(201);
    expect(response.body.id).toBeTruthy();
    expect(mocks.send).toHaveBeenCalledWith('t-1', 'user-1');
    expect(mocks.insert).toHaveBeenCalled();
  });
  it('denies observers before storing an attachment', async () => {
    mocks.send.mockRejectedValue(new Error('FORBIDDEN'));
    const response = await request(app())
      .post('/threads/t-1/voice')
      .attach('file', Buffer.from('audio'), {
        filename: 'voice.bin',
        contentType: 'application/octet-stream',
      });
    expect(response.status).toBe(403);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it('rejects unsupported file formats', async () => {
    const response = await request(app())
      .post('/threads/t-1/voice')
      .attach('file', Buffer.from('<html>'), { filename: 'voice.html', contentType: 'text/html' });
    expect(response.status).not.toBe(201);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it('requires thread read access before returning a recording', async () => {
    const response = await request(app()).get(`/threads/t-1/voice/${id}`);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    mocks.read.mockRejectedValueOnce(new Error('FORBIDDEN'));
    expect((await request(app()).get(`/threads/t-1/voice/${id}`)).status).toBe(403);
  });
});
