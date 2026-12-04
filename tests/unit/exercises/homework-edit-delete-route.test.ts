/**
 * Unit test — HTTP contract của `PATCH` / `DELETE /exercises/:id`.
 *
 * Trọng tâm (contract, không phải implementation detail):
 *
 * 1. **Phân quyền** — chỉ tham vấn viên phụ trách mới sửa/xoá được bài.
 * 2. **Validate input** — title quá dài / dueDate sai định dạng → 422.
 * 3. **Thông báo cho bệnh nhân** — đúng **một lần** sau mutation thành công.
 * 4. **Không thông báo khi mutation thất bại** — lỗi 403/404/409 → 0 lần
 *    dispatch.
 * 5. **Thông báo không chứa thông tin nhạy cảm** — chỉ `exerciseId`,
 *    `exerciseTitle`, `dueDate`; tuyệt đối không có `answer`, `description`
 *    hay tên pháp lý bệnh nhân.
 *
 * Service bị mock để test tập trung vào hợp đồng HTTP + hành vi thông báo.
 */
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: 'therapist' as 'therapist' | 'client' | 'supervisor' | 'admin',
  userId: 't1',
  update: vi.fn(),
  softDelete: vi.fn(),
  dispatch: vi.fn(),
  auditRecord: vi.fn(),
  getById: vi.fn(),
}));

vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = {
      id: mocks.userId,
      role: mocks.role,
      email: '',
      fullName: '',
    };
    next();
  },
  roleGuard:
    (...allowed: string[]) =>
    (req: Request, _res: Response, next: NextFunction) => {
      if (!req.user || !allowed.includes(req.user.role)) {
        next(
          Object.assign(new Error('forbidden'), {
            status: 403,
            code: 'FORBIDDEN',
          }),
        );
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
    update = mocks.update;
    softDelete = mocks.softDelete;
    getById = mocks.getById;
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
  mocks.update.mockResolvedValue({
    id: 'ex-1',
    clientId: 'c1',
    counselorId: 't1',
    title: 'Bài đã sửa',
    description: null,
    dueDate: '2027-01-15',
    status: 'assigned',
    answer: null,
    submittedAt: null,
    worksheetSnapshot: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  mocks.softDelete.mockResolvedValue({
    id: 'ex-1',
    clientId: 'c1',
    counselorId: 't1',
    title: 'Bài đã sửa',
    description: null,
    dueDate: null,
    status: 'assigned',
    answer: null,
    submittedAt: null,
    worksheetSnapshot: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  mocks.dispatch.mockResolvedValue({
    channels: { in_app: { ok: true, error: null }, email: { ok: false, error: null }, web_push: { ok: false, error: null } },
    skipped: [],
  });
  mocks.auditRecord.mockResolvedValue(undefined);
});

describe('PATCH /exercises/:id — sửa bài tập', () => {
  it('trả về bài đã cập nhật', async () => {
    const response = await request(app)
      .patch('/exercises/ex-1')
      .send({ title: 'Bài đã sửa', dueDate: '2027-01-15' });

    expect(response.status).toBe(200);
    expect(response.body.title).toBe('Bài đã sửa');
    expect(response.body.dueDate).toBe('2027-01-15');
  });

  it('gửi đúng field được cập nhật xuống service', async () => {
    await request(app)
      .patch('/exercises/ex-1')
      .send({ title: 'Tiêu đề mới', description: 'Mô tả mới', dueDate: '2027-02-01' });

    expect(mocks.update).toHaveBeenCalledTimes(1);
    const payload = mocks.update.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).toMatchObject({
      title: 'Tiêu đề mới',
      description: 'Mô tả mới',
      dueDate: '2027-02-01',
    });
    expect(payload.actor).toMatchObject({ id: 't1', role: 'therapist' });
  });

  it('bệnh nhân không sửa được bài (403) và KHÔNG gửi thông báo', async () => {
    mocks.role = 'client';
    mocks.userId = 'c1';

    const response = await request(app).patch('/exercises/ex-1').send({ title: 'Tự sửa' });

    expect(response.status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('từ chối title quá dài (422)', async () => {
    const response = await request(app)
      .patch('/exercises/ex-1')
      .send({ title: 'x'.repeat(501) });

    expect(response.status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('từ chối dueDate sai định dạng (422)', async () => {
    const response = await request(app)
      .patch('/exercises/ex-1')
      .send({ dueDate: '15/01/2027' });

    expect(response.status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('từ chối title rỗng (422)', async () => {
    const response = await request(app).patch('/exercises/ex-1').send({ title: '' });

    expect(response.status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('từ chối body không có field nào được sửa (422)', async () => {
    const response = await request(app).patch('/exercises/ex-1').send({});

    expect(response.status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('gửi thông báo cho bệnh nhân ĐÚNG MỘT LẦN sau khi sửa thành công', async () => {
    const response = await request(app)
      .patch('/exercises/ex-1')
      .send({ title: 'Bài đã sửa', dueDate: '2027-01-15' });

    expect(response.status).toBe(200);
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
    const [event, ctx] = mocks.dispatch.mock.calls[0] as [string, Record<string, unknown>];
    expect(event).toBe('exercise_updated');
    expect(ctx).toMatchObject({ userId: 'c1', actorId: 't1' });
  });

  it('thông báo KHÔNG chứa dữ liệu nhạy cảm (answer / description / tên bệnh nhân)', async () => {
    await request(app)
      .patch('/exercises/ex-1')
      .send({ title: 'Bài đã sửa' });

    const [, ctx] = mocks.dispatch.mock.calls[0] as [string, Record<string, unknown>];
    const data = ctx.data as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(['dueDate', 'exerciseId', 'exerciseTitle']);
    expect(data).not.toHaveProperty('answer');
    expect(data).not.toHaveProperty('description');
    expect(data).not.toHaveProperty('clientName');
    expect(data).not.toHaveProperty('clientEmail');
  });

  it('KHÔNG gửi thông báo khi service ném lỗi (403 từ service)', async () => {
    mocks.update.mockRejectedValue(
      Object.assign(new Error('Bài tập này không thuộc phạm vi phụ trách của bạn.'), {
        status: 403,
        code: 'FORBIDDEN',
      }),
    );

    const response = await request(app).patch('/exercises/ex-1').send({ title: 'Bài đã sửa' });

    expect(response.status).toBe(403);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('KHÔNG gửi thông báo khi service ném lỗi (409 khoá worksheet)', async () => {
    mocks.update.mockRejectedValue(
      Object.assign(new Error('Không thể đổi worksheet sau khi bệnh nhân đã nộp bài.'), {
        status: 409,
        code: 'CONFLICT',
      }),
    );

    const response = await request(app).patch('/exercises/ex-1').send({ title: 'Bài đã sửa' });

    expect(response.status).toBe(409);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('vẫn trả 200 khi thông báo thất bại (mutation đã thành công)', async () => {
    mocks.dispatch.mockRejectedValue(new Error('socket down'));

    const response = await request(app).patch('/exercises/ex-1').send({ title: 'Bài đã sửa' });

    expect(response.status).toBe(200);
    expect(response.body.title).toBe('Bài đã sửa');
  });
});

describe('DELETE /exercises/:id — xoá bài tập', () => {
  it('xoá mềm thành công', async () => {
    const response = await request(app).delete('/exercises/ex-1');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ deleted: true });
    expect(mocks.softDelete).toHaveBeenCalledTimes(1);
    expect(mocks.softDelete.mock.calls[0]?.[1]).toMatchObject({
      actor: { id: 't1', role: 'therapist' },
    });
  });

  it('bệnh nhân không xoá được bài (403) và KHÔNG gửi thông báo', async () => {
    mocks.role = 'client';
    mocks.userId = 'c1';

    const response = await request(app).delete('/exercises/ex-1');

    expect(response.status).toBe(403);
    expect(mocks.softDelete).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('gửi thông báo cho bệnh nhân ĐÚNG MỘT LẦN sau khi xoá thành công', async () => {
    const response = await request(app).delete('/exercises/ex-1');

    expect(response.status).toBe(200);
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
    const [event, ctx] = mocks.dispatch.mock.calls[0] as [string, Record<string, unknown>];
    expect(event).toBe('exercise_deleted');
    expect(ctx).toMatchObject({ userId: 'c1', actorId: 't1' });
  });

  it('thông báo xoá KHÔNG chứa dữ liệu nhạy cảm', async () => {
    await request(app).delete('/exercises/ex-1');

    const [, ctx] = mocks.dispatch.mock.calls[0] as [string, Record<string, unknown>];
    const data = ctx.data as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(['exerciseId', 'exerciseTitle']);
    expect(data).not.toHaveProperty('answer');
    expect(data).not.toHaveProperty('description');
  });

  it('KHÔNG gửi thông báo khi xoá thất bại (404)', async () => {
    mocks.softDelete.mockRejectedValue(
      Object.assign(new Error('Không tìm thấy exercise'), {
        status: 404,
        code: 'NOT_FOUND',
      }),
    );

    const response = await request(app).delete('/exercises/ex-1');

    expect(response.status).toBe(404);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('vẫn trả 200 khi thông báo thất bại (xoá đã thành công)', async () => {
    mocks.dispatch.mockRejectedValue(new Error('socket down'));

    const response = await request(app).delete('/exercises/ex-1');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ deleted: true });
  });
});
