/**
 * Unit test — HTTP contract của `PATCH /exercises/:id` khi sửa **chi tiết** đề bài.
 *
 * Tham vấn viên phải chữa được đề bài đã giao, không chỉ tiêu đề: tài liệu đính
 * kèm, chính sách nộp trễ, tiêu chí chấm. Trọng tâm của file này:
 *
 * 1. `materials` / `allowLateSubmission` được chuyển xuống service.
 * 2. `rubric` được ghi vào `exercise_rubrics` (bảng riêng) — xoá tiêu chí cũ,
 *    ghi tiêu chí mới trong **một** transaction.
 * 3. **Khoá rubric khi đã có bài nộp** — trả 409, không ghi gì, không thông báo.
 * 4. Field không được gửi thì **không** bị đụng tới.
 */
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  dispatch: vi.fn(),
  auditRecord: vi.fn(),
  /** Số bài nộp đã có của bài tập — quyết định rubric có bị khoá hay không. */
  versionCount: 0,
  deletedRubric: vi.fn(),
  insertedRubric: vi.fn(),
}));

vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = { id: 't1', role: 'therapist', email: '', fullName: '' };
    next();
  },
  roleGuard:
    (...allowed: string[]) =>
    (req: Request, res: Response, next: NextFunction) => {
      if (!req.user || !allowed.includes(req.user.role)) {
        res.status(403).json({ message: 'forbidden' });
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
    softDelete = vi.fn();
    getById = vi.fn();
  },
}));

import { createExercisesRouter } from '../../../src/modules/exercises/presentation/exercises.routes.js';
import type { Db } from '../../../src/database/db.js';

/**
 * DB tối giản — chỉ đủ cho 3 thao tác route dùng trực tiếp:
 * đếm `exercise_versions`, xoá và ghi `exercise_rubrics`.
 */
function stubDb() {
  return {
    select: () => ({
      from: () => ({
        where: () =>
          Promise.resolve(
            Array.from({ length: mocks.versionCount }, (_, index) => ({ id: `v${index}` })),
          ),
      }),
    }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        delete: () => ({ where: (value: unknown) => mocks.deletedRubric(value) }),
        insert: () => ({ values: (value: unknown) => mocks.insertedRubric(value) }),
      }),
  } as unknown as Db;
}

const app = express();
app.use(express.json());
app.use('/exercises', createExercisesRouter(stubDb()));
app.use(
  (err: { status?: number; message: string; code?: string }, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err.status ?? 500).json({ message: err.message, code: err.code });
  },
);

const UPDATED = {
  id: 'ex-1',
  clientId: 'c1',
  counselorId: 't1',
  title: 'Bài đã sửa',
  description: null,
  dueDate: null,
  allowLateSubmission: true,
  materials: [],
  status: 'assigned',
  answer: null,
  submittedAt: null,
  worksheetSnapshot: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.versionCount = 0;
  mocks.update.mockResolvedValue(UPDATED);
  mocks.dispatch.mockResolvedValue({ channels: {}, skipped: [] });
  mocks.auditRecord.mockResolvedValue(undefined);
});

describe('PATCH /exercises/:id — sửa chi tiết đề bài', () => {
  it('chuyển materials và allowLateSubmission xuống service', async () => {
    const materials = [{ url: 'https://example.org/a.pdf', name: 'A' }];
    const response = await request(app)
      .patch('/exercises/ex-1')
      .send({ materials, allowLateSubmission: false });

    expect(response.status).toBe(200);
    const payload = mocks.update.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.materials).toEqual(materials);
    expect(payload.allowLateSubmission).toBe(false);
  });

  it('ghi tiêu chí chấm vào exercise_rubrics khi bài chưa có bài nộp', async () => {
    const rubric = [{ id: 'r1', label: 'Đúng cấu trúc', maxScore: 10 }];
    const response = await request(app).patch('/exercises/ex-1').send({ rubric });

    expect(response.status).toBe(200);
    expect(mocks.deletedRubric).toHaveBeenCalledTimes(1);
    expect(mocks.insertedRubric).toHaveBeenCalledWith({
      exerciseId: 'ex-1',
      criteria: JSON.stringify(rubric),
    });
  });

  it('xoá hết tiêu chí khi gửi mảng rỗng', async () => {
    const response = await request(app).patch('/exercises/ex-1').send({ rubric: [] });

    expect(response.status).toBe(200);
    expect(mocks.deletedRubric).toHaveBeenCalledTimes(1);
    expect(mocks.insertedRubric).not.toHaveBeenCalled();
  });

  it('từ chối (409) khi đổi tiêu chí của bài đã có bài nộp', async () => {
    mocks.versionCount = 1;
    const response = await request(app)
      .patch('/exercises/ex-1')
      .send({ rubric: [{ id: 'r1', label: 'Mới', maxScore: 5 }] });

    expect(response.status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.deletedRubric).not.toHaveBeenCalled();
    expect(mocks.insertedRubric).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('vẫn sửa được tiêu đề của bài đã nộp (chỉ rubric bị khoá)', async () => {
    mocks.versionCount = 1;
    const response = await request(app).patch('/exercises/ex-1').send({ title: 'Tiêu đề mới' });

    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.insertedRubric).not.toHaveBeenCalled();
  });

  it('không ghi rubric khi client không gửi field đó', async () => {
    await request(app).patch('/exercises/ex-1').send({ title: 'Chỉ tiêu đề' });

    expect(mocks.deletedRubric).not.toHaveBeenCalled();
    expect(mocks.insertedRubric).not.toHaveBeenCalled();
    const payload = mocks.update.mock.calls[0]?.[1] as Record<string, unknown>;
    // Route luôn truyền khoá với `undefined`; service chỉ ghi field `!== undefined`.
    expect(payload.materials).toBeUndefined();
    expect(payload.allowLateSubmission).toBeUndefined();
  });

  it('từ chối tiêu chí quá dài (422) và không ghi gì', async () => {
    const response = await request(app)
      .patch('/exercises/ex-1')
      .send({ rubric: [{ id: 'r1', label: 'x'.repeat(201), maxScore: 5 }] });

    expect(response.status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.insertedRubric).not.toHaveBeenCalled();
  });

  it('từ chối tài liệu có url không hợp lệ (422)', async () => {
    const response = await request(app)
      .patch('/exercises/ex-1')
      .send({ materials: [{ url: 'ftp://x/a.pdf', name: 'A' }] });

    expect(response.status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
