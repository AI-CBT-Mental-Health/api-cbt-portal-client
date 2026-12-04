import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/database/db.js';

const mocks = vi.hoisted(() => ({ save: vi.fn(), appointment: vi.fn(), rows: vi.fn() }));
vi.mock('../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: 'client-1', role: 'client' } as NonNullable<express.Request['user']>;
    next();
  },
}));
vi.mock('../../src/core/http/rateLimit.js', () => ({
  clinicalLimiter: (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
    next(),
}));
vi.mock('../../src/modules/session-room/application/learningRoomService.js', () => ({
  LearningRoomService: class {
    appointment = mocks.appointment;
  },
}));
vi.mock('../../src/modules/session-room/application/sessionRecordingService.js', () => ({
  SessionRecordingService: class {
    save = mocks.save;
  },
}));
import { recordingRouter } from '../../src/modules/session-room/presentation/recording.routes.js';

const callId = '11111111-1111-4111-8111-111111111111';
function app() {
  const database = { select: () => ({ from: () => ({ where: mocks.rows }) }) } as unknown as Db;
  const server = express();
  server.use(recordingRouter(database));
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
function upload(server: ReturnType<typeof app>) {
  return request(server)
    .post('/session-1/recordings')
    .field('callId', callId)
    .field('durationSeconds', '42')
    .attach('file', Buffer.from('audio'), { filename: 'call.webm', contentType: 'audio/webm' });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.appointment.mockResolvedValue({ session: { id: 'session-1' }, observer: false });
  mocks.rows.mockResolvedValueOnce([{ id: 'room-1' }]).mockResolvedValueOnce([{ id: callId }]);
});
describe('recording upload route', () => {
  it.each([
    { created: true, status: 201 },
    { created: false, status: 200 },
  ])('returns $status for created=$created using the persisted id', async ({ created, status }) => {
    mocks.save.mockResolvedValue({ id: 'saved-recording', created });
    const response = await upload(app());
    expect(response.status).toBe(status);
    expect(response.body).toEqual({ id: 'saved-recording' });
    expect(mocks.save).toHaveBeenCalledWith({
      roomId: 'room-1',
      callId,
      uploadedBy: 'client-1',
      mime: 'audio/webm',
      durationSeconds: 42,
      audio: Buffer.from('audio'),
    });
  });
  it('does not save uploads from observers', async () => {
    mocks.appointment.mockResolvedValue({ session: { id: 'session-1' }, observer: true });
    const response = await upload(app());
    expect(response.status).toBe(403);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('does not save a call that does not belong to the room', async () => {
    mocks.rows
      .mockReset()
      .mockResolvedValueOnce([{ id: 'room-1' }])
      .mockResolvedValueOnce([]);
    const response = await upload(app());
    expect(response.status).toBe(403);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
