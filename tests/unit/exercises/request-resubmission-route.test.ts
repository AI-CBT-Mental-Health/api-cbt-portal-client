/**
 * Unit test — HTTP contract của `POST /exercises/:id/request-resubmission`.
 *
 * Route này phục vụ bài nộp **một lượt** (đường cũ, không có
 * `exercise_versions`). Trọng tâm hợp đồng:
 *
 * 1. Lý do nộp lại là **bắt buộc** — không có lý do thì thân chủ không biết
 *    phải sửa gì.
 * 2. Chỉ tham vấn viên phụ trách mới gọi được (service ném 403 → không gửi
 *    thông báo).
 * 3. Thông báo `exercise_revision_requested` gửi **đúng một lần**, sau khi
 *    mutation thành công, và không chứa dữ liệu lâm sàng (bài làm, mô tả).
 */
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: 'therapist' as 'therapist' | 'client' | 'supervisor' | 'admin',
  userId: 't1',
  requestRevision: vi.fn(),
  dispatch: vi.fn(),
  auditRecord: vi.fn(),
}));

vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = { id: mocks.userId, role: mocks.role, email: '', fullName: '' };
    next();
  },
  roleGuard:
    (...allowed: string[]) =>
    (req: Request, _res: Response, next: NextFunction) => {
      if (!req.user || !allowed.includes(req.user.role)) {
        next(Object.assign(new Error('forbidden'), { status: 403, code: 'FORBIDDEN' }));
        return;
      }
      next();
    },
}));

vi.mock('../../../src/core/http/rateLimit.js', () => ({
  clinicalLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../../../src/modules/notifications/domain/notificationService.js', () => ({
  NotificationService: class {
    dispatch = mocks.dispatch;
  },
}));

vi.mock('../../../src/modules/audit/application/DrizzleAuditService.js', () => ({
  DrizzleAuditService: class {
    record = mocks.auditRecord;
  },
}));

vi.mock('../../../src/modules/exercises/application/ExerciseService.js', () => ({
  ExerciseService: class {
    requestRevision = mocks.requestRevision;
  },
}));

import { createExercisesRouter } from '../../../src/modules/exercises/presentation/exercises.routes.js';
import type { Db } from '../../../src/database/db.js';

const app = express();
app.use(express.json());
app.use('/exercises', createExercisesRouter({} as Db));
app.use(
  (
    err: { status?: number; message: string; code?: string },
    _req: Request,
    res: Response,
    _next: NextFunction,
  ) => {
    res.status(err.status ?? 500).json({ message: err.message, code: err.code });
  },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.role = 'therapist';
  mocks.userId = 't1';
  mocks.requestRevision.mockResolvedValue({
    id: 'ex-1',
    clientId: 'c1',
    counselorId: 't1',
    title: 'Nhật ký suy nghĩ',
    description: null,
    dueDate: null,
    status: 'revision_requested',
    answer: { text: 'bài làm cũ' },
    submittedAt: '2026-12-01T00:00:00.000Z',
    gradeScore: null,
    gradeFeedback: 'Bài lạc đề, cần làm lại theo đúng cột (2).',
    gradedById: 't1',
    worksheetSnapshot: null,
    sessionNumber: null,
    clientName: 'Thân chủ (@c1)',
    materials: [],
    allowLateSubmission: true,
    sessionId: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
  });
  mocks.dispatch.mockResolvedValue({
    channels: {
      in_app: { ok: true, error: null },
      email: { ok: false, error: null },
      web_push: { ok: false, error: null },
    },
    skipped: [],
  });
  mocks.auditRecord.mockResolvedValue(undefined);
});

describe('POST /exercises/:id/request-resubmission', () => {
  it('yêu cầu nộp lại thành công và trả bài ở trạng thái revision_requested', async () => {
    const response = await request(app)
      .post('/exercises/ex-1/request-resubmission')
      .send({ feedback: 'Bài lạc đề, cần làm lại theo đúng cột (2).' });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('revision_requested');
    expect(mocks.requestRevision).toHaveBeenCalledWith(
      'ex-1',
      expect.objectContaining({
        actor: { id: 't1', role: 'therapist' },
        feedback: 'Bài lạc đề, cần làm lại theo đúng cột (2).',
      }),
    );
  });

  it('từ chối khi thiếu lý do (422) và không gửi thông báo', async () => {
    const response = await request(app)
      .post('/exercises/ex-1/request-resubmission')
      .send({ feedback: '   ' });

    expect(response.status).toBe(422);
    expect(mocks.requestRevision).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('từ chối khi thiếu hẳn field feedback (422)', async () => {
    const response = await request(app).post('/exercises/ex-1/request-resubmission').send({});

    expect(response.status).toBe(422);
    expect(mocks.requestRevision).not.toHaveBeenCalled();
  });

  it('thân chủ không gọi được (403) và không gửi thông báo', async () => {
    mocks.role = 'client';
    mocks.userId = 'c1';

    const response = await request(app)
      .post('/exercises/ex-1/request-resubmission')
      .send({ feedback: 'Tự yêu cầu' });

    expect(response.status).toBe(403);
    expect(mocks.requestRevision).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('gửi thông báo exercise_revision_requested đúng một lần cho thân chủ', async () => {
    await request(app)
      .post('/exercises/ex-1/request-resubmission')
      .send({ feedback: 'Cần bổ sung cột (5).' });

    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
    const [event, ctx] = mocks.dispatch.mock.calls[0] as [string, Record<string, unknown>];
    expect(event).toBe('exercise_revision_requested');
    expect(ctx).toMatchObject({
      userId: 'c1',
      actorId: 't1',
      actionUrl: '/client/assignments/ex-1/work',
    });
    expect((ctx.data as Record<string, unknown>).reason).toBe('Cần bổ sung cột (5).');
  });

  it('thông báo không lộ nội dung bài làm hay mô tả', async () => {
    await request(app)
      .post('/exercises/ex-1/request-resubmission')
      .send({ feedback: 'Cần bổ sung cột (5).' });

    const [, ctx] = mocks.dispatch.mock.calls[0] as [string, Record<string, unknown>];
    const data = ctx.data as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(['exerciseId', 'exerciseTitle', 'reason']);
    expect(data).not.toHaveProperty('answer');
    expect(data).not.toHaveProperty('description');
  });

  it('không gửi thông báo khi service từ chối (403 ngoài phạm vi)', async () => {
    mocks.requestRevision.mockRejectedValue(
      Object.assign(new Error('Bài tập này không thuộc phạm vi phụ trách của bạn.'), {
        status: 403,
        code: 'FORBIDDEN',
      }),
    );

    const response = await request(app)
      .post('/exercises/ex-1/request-resubmission')
      .send({ feedback: 'Cần sửa' });

    expect(response.status).toBe(403);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('vẫn trả 200 khi thông báo thất bại (yêu cầu đã ghi DB)', async () => {
    mocks.dispatch.mockRejectedValue(new Error('socket down'));

    const response = await request(app)
      .post('/exercises/ex-1/request-resubmission')
      .send({ feedback: 'Cần sửa' });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('revision_requested');
  });
});
