import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/database/db.js';
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  audit: vi.fn(),
  notify: vi.fn(),
  enrollment: vi.fn(),
  thread: vi.fn(),
  event: vi.fn(),
}));
vi.mock('../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: 'client-1', role: 'client' } as NonNullable<express.Request['user']>;
    next();
  },
  roleGuard: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../../src/modules/therapy-sessions/application/TherapySessionService.js', () => ({
  TherapySessionService: class {
    getById = mocks.get;
    update = mocks.update;
    assertEnrollment = mocks.enrollment;
  },
}));
vi.mock('../../src/modules/audit/application/DrizzleAuditService.js', () => ({
  DrizzleAuditService: class {
    record = mocks.audit;
  },
}));
vi.mock('../../src/modules/notifications/domain/notificationService.js', () => ({
  NotificationService: class {
    dispatch = mocks.notify;
  },
}));
vi.mock('../../src/modules/treatment/application/TreatmentService.js', () => ({
  TreatmentService: class {},
}));
vi.mock('../../src/modules/chat/domain/chatService.js', () => ({
  ChatService: class {
    getOrCreateThread = mocks.thread;
  },
}));
vi.mock('../../src/modules/chat/domain/systemEventsStore.js', () => ({
  addSystemEvent: mocks.event,
}));
import { createTherapySessionsRouter } from '../../src/modules/therapy-sessions/presentation/sessions.routes.js';
function app() {
  const server = express();
  server.use(express.json());
  server.use(createTherapySessionsRouter({} as Db));
  server.use(
    (
      err: { statusCode?: number; status?: number },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => res.sendStatus(err.statusCode || err.status || 422),
  );
  return server;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({
    id: 's1',
    clientId: 'client-1',
    counselorId: 't1',
    status: 'proposed',
  });
  mocks.update.mockImplementation((_id, patch) =>
    Promise.resolve({ id: 's1', counselorId: 't1', courseId: 'c1', status: patch.status }),
  );
});
describe('client appointment response API', () => {
  it('sends a durable room link only for the assigned therapist and confirmed appointment', async () => {
    mocks.get.mockResolvedValue({
      id: 's1',
      clientId: 'other-client',
      counselorId: 'client-1',
      courseId: 'c1',
      sessionNumber: 2,
      status: 'scheduled',
    });
    mocks.thread.mockResolvedValue({ id: 'thread-1' });
    mocks.event.mockResolvedValue({ title: 'Mời vào phiên' });
    expect((await request(app()).post('/sessions/s1/invite')).status).toBe(201);
    expect(mocks.event).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        linkTarget:
          '/therapist/clients/other-client/courses/c1?sessionNumber=2&appointmentId=s1&tab=room',
      }),
    );
    mocks.get.mockResolvedValue({ counselorId: 'someone-else', status: 'scheduled' });
    expect((await request(app()).post('/sessions/s1/invite')).status).not.toBe(201);
  });
  it('confirms and notifies the therapist', async () => {
    expect(
      (await request(app()).post('/sessions/s1/respond').send({ action: 'confirm' })).status,
    ).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('s1', {
      status: 'scheduled',
      expectedStatus: 'proposed',
    });
    expect(mocks.notify).toHaveBeenCalledWith(
      'session_confirmed',
      expect.objectContaining({ userId: 't1' }),
    );
  });
  it('retains declined appointment and reason in the audit', async () => {
    expect(
      (
        await request(app())
          .post('/sessions/s1/respond')
          .send({ action: 'decline', reason: 'Bận việc' })
      ).status,
    ).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ response: 'decline', reason: 'Bận việc' }),
      }),
    );
    expect(mocks.notify).toHaveBeenCalledWith(
      'session_cancelled',
      expect.objectContaining({ userId: 't1' }),
    );
  });
  it('rejects another client and missing reasons', async () => {
    mocks.get.mockResolvedValueOnce({ clientId: 'other', status: 'proposed' });
    expect(
      (await request(app()).post('/sessions/s1/respond').send({ action: 'confirm' })).status,
    ).not.toBe(200);
    expect(
      (await request(app()).post('/sessions/s1/respond').send({ action: 'decline' })).status,
    ).not.toBe(200);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
