/**
 * Unit test — hợp đồng phân trang của `GET /exercises`.
 *
 * ## Vì sao cần test này
 *
 * Danh sách bài tập của bệnh nhân dài ngày có thể lên hàng trăm dòng. FE chỉ
 * tải một trang và dựa vào **`total`** để dựng `ListPagination`, cùng
 * **`counts`** để in "x/y bài đã hoàn thành" trên toàn bộ danh sách — đoán
 * theo `rows.length` sẽ sai ngay khi danh sách vừa khít số bài mỗi trang.
 *
 * Test khoá 4 điểm:
 * 1. `total` + `counts` có mặt và là **số** (MSSQL `count()` trả string).
 * 2. `hasMore` tính từ `page × limit < total`, không từ `rows.length`.
 * 3. Client luôn bị ép `clientId = req.user.id` (không đọc `?clientId=`).
 * 4. `page`/`limit` của query được chuyển xuống service.
 */
import express, { type Request, type Response, type NextFunction } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  count: vi.fn(),
  counts: vi.fn(),
}));

vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = { id: 'client-1', role: 'client', email: '', fullName: '' };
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

vi.mock('../../../src/modules/exercises/application/ExerciseService.js', () => ({
  ExerciseService: class {
    list = mocks.list;
    count = mocks.count;
    counts = mocks.counts;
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

const ROW = { id: 'ex-1', clientId: 'client-1', title: 'Nhật ký', status: 'assigned' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue([ROW]);
  mocks.count.mockResolvedValue(42);
  mocks.counts.mockResolvedValue({ assigned: 40, submitted: 1, graded: 1 });
});

describe('GET /exercises — phân trang ở BE', () => {
  it('trả exercises + total + counts + hasMore cho một trang', async () => {
    const response = await request(app).get('/exercises?page=1&limit=20');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      exercises: [ROW],
      total: 42,
      counts: { assigned: 40, submitted: 1, graded: 1 },
      page: 1,
      limit: 20,
      hasMore: true,
    });
    // Dòng "x/y bài đã hoàn thành" cần số, không phải string từ MSSQL.
    expect(typeof response.body.total).toBe('number');
  });

  it('hasMore = false khi trang cuối đã chứa hết dữ liệu', async () => {
    mocks.count.mockResolvedValue(20);

    const response = await request(app).get('/exercises?page=1&limit=20');

    expect(response.body.hasMore).toBe(false);
    expect(response.body.total).toBe(20);
  });

  it('hasMore vẫn true khi trang vừa khít nhưng còn trang sau', async () => {
    mocks.count.mockResolvedValue(41);

    const response = await request(app).get('/exercises?page=2&limit=20');

    expect(response.body.hasMore).toBe(true);
  });

  it('client luôn bị ép clientId = chính mình, bỏ qua ?clientId= của người khác', async () => {
    await request(app).get('/exercises?clientId=someone-else&page=1&limit=20');

    const filter = mocks.list.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(filter.clientId).toBe('client-1');
    expect(mocks.count.mock.calls[0]?.[0]).toMatchObject({ clientId: 'client-1' });
  });

  it('chuyển page/limit của query xuống service', async () => {
    await request(app).get('/exercises?page=3&limit=50');

    expect(mocks.list.mock.calls[0]?.[0]).toMatchObject({ page: 3, limit: 50 });
  });

  it('từ chối page không hợp lệ (422), không gọi service', async () => {
    const response = await request(app).get('/exercises?page=0');

    expect(response.status).toBe(422);
    expect(mocks.list).not.toHaveBeenCalled();
  });
});
