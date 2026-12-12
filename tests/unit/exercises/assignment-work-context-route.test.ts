/**
 * Unit test — hợp đồng của `GET /exercises/:id/work`.
 *
 * ## Vì sao cần test này
 *
 * Trang chấm bài riêng của tham vấn viên (`/therapist/assignments/:exerciseId`)
 * được mở trực tiếp bằng URL — không đi qua danh sách — nên nó **không** có
 * sẵn `clientName` / `sessionNumber` / `courseId` / điểm đã chấm. Nếu route
 * không trả kèm, trang phải gọi thêm 2–3 request chỉ để hiện một dòng nhãn,
 * hoặc tệ hơn là hiện "Thân chủ" chung chung.
 *
 * Test khoá 4 điểm:
 * 1. `clientName` đúng chính sách `Biệt danh (@mã)` — **không** phải tên pháp lý.
 * 2. `sessionNumber` + `courseId` lấy từ buổi của bài (để dựng link sửa đề bài).
 * 3. `gradeScore` / `gradeFeedback` có mặt cho nhánh chấm một lượt kiểu cũ.
 * 4. `Cache-Control: private, no-store` — bài nộp là dữ liệu lâm sàng, không
 *    được nằm trong cache dùng chung.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';

const mocks = vi.hoisted(() => ({
  role: 'therapist',
  userId: 't1',
}));

vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = { id: mocks.userId, role: mocks.role, email: '', fullName: '' };
    next();
  },
}));

vi.mock('../../../src/core/http/rateLimit.js', () => ({
  clinicalLimiter: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../../../src/modules/exercises/application/submissionAccess.js', () => ({
  exerciseAccess: vi.fn(() => ({
    id: 'ex-1',
    clientId: 'c1',
    counselorId: 't1',
    sessionId: 's1',
    title: 'Nhật ký suy nghĩ 7 cột',
    description: '<p>Hoàn thành 7 cột.</p>',
    dueDate: '2026-12-20',
    status: 'submitted',
    allowLateSubmission: true,
    materials: '[]',
    answer: null,
    submittedAt: '2026-12-11T02:00:00.000Z',
    gradedAt: null,
    gradedById: null,
    gradeScore: 78,
    gradeFeedback: 'Cần cụ thể hơn ở cột bằng chứng.',
    worksheetSnapshot: null,
    deletedAt: null,
    createdAt: '2026-12-10T02:00:00.000Z',
    updatedAt: '2026-12-10T02:00:00.000Z',
  })),
}));

import { submissionReviewRouter } from '../../../src/modules/exercises/presentation/submissionReview.routes.js';
import type { Db } from '../../../src/database/db.js';

const ROWS: Record<string, unknown[]> = {
  exercise_versions: [],
  exercise_rubrics: [],
  exercise_files: [],
  users: [{ nickname: 'Bông', uniqueCode: '@bong-7x3k' }],
  curriculum_sessions: [{ number: 3, curriculumId: 'course-1' }],
};

function tableNameOf(table: unknown): string {
  try {
    return getTableName(table as Parameters<typeof getTableName>[0]).toLowerCase();
  } catch {
    return '';
  }
}

/**
 * DB giả: mỗi bảng trả một tập hàng cố định, mọi bước nối chuỗi trả lại chính
 * nó. Route chỉ đọc (select) nên không cần mô phỏng ghi.
 */
function fakeDb(): Db {
  const chainFor = (table: unknown) => {
    const rows = ROWS[tableNameOf(table)] ?? [];
    const chain: Record<string, unknown> = {};
    for (const step of ['where', 'orderBy', 'limit', 'offset']) {
      chain[step] = () => chain;
    }
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(rows).then(resolve);
    return chain;
  };

  return {
    select: () => ({ from: (table: unknown) => chainFor(table) }),
  } as unknown as Db;
}

const app = express();
app.use(express.json());
app.use('/exercises', submissionReviewRouter(fakeDb()));
app.use(
  (
    err: { status?: number; message: string },
    _req: Request,
    res: Response,
    _next: NextFunction,
  ) => {
    res.status(err.status ?? 500).json({ message: err.message });
  },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.role = 'therapist';
  mocks.userId = 't1';
});

describe('GET /exercises/:id/work — ngữ cảnh hiển thị cho trang chấm bài', () => {
  it('trả tên hiển thị của thân chủ theo đúng chính sách Biệt danh (@mã)', async () => {
    const response = await request(app).get('/exercises/ex-1/work');

    expect(response.status).toBe(200);
    expect(response.body.assignment.clientName).toBe('Bông (@bong-7x3k)');
    expect(response.body.assignment.clientId).toBe('c1');
  });

  it('trả sessionNumber + courseId để dựng link sửa đề bài', async () => {
    const response = await request(app).get('/exercises/ex-1/work');

    expect(response.body.assignment.sessionNumber).toBe(3);
    expect(response.body.assignment.courseId).toBe('course-1');
  });

  it('trả điểm và nhận xét đã chấm cho nhánh bài nộp một lượt', async () => {
    const response = await request(app).get('/exercises/ex-1/work');

    expect(response.body.assignment.gradeScore).toBe(78);
    expect(response.body.assignment.gradeFeedback).toBe('Cần cụ thể hơn ở cột bằng chứng.');
  });

  it('không cho cache dùng chung giữ bài nộp lâm sàng', async () => {
    const response = await request(app).get('/exercises/ex-1/work');

    expect(response.headers['cache-control']).toBe('private, no-store');
  });

  it('vẫn mở được khi buổi đã bị xoá — courseId/sessionNumber rơi về null', async () => {
    ROWS.curriculum_sessions = [];
    const response = await request(app).get('/exercises/ex-1/work');

    expect(response.status).toBe(200);
    expect(response.body.assignment.sessionNumber).toBeNull();
    expect(response.body.assignment.courseId).toBeNull();
    ROWS.curriculum_sessions = [{ number: 3, curriculumId: 'course-1' }];
  });
});
