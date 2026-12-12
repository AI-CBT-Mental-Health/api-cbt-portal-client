/**
 * Unit test — `GET /notifications/logs` phân trang server-side.
 *
 * Trọng tâm: lịch sử thông báo của người dùng dài vô hạn theo thời gian sử
 * dụng, nên endpoint phải phân trang ở BE thay vì trả cả bảng về FE.
 * Test khoá hợp đồng:
 *
 * 1. `page`/`limit` mặc định (1 / 20) khi không truyền query.
 * 2. `limit` vượt trần → 422 thay vì kéo cả bảng log.
 * 3. `total` là TỔNG số bản ghi, không phải số bản ghi của trang.
 * 4. `offset` tính đúng từ `page` + `limit`; `hasMore` đúng ở trang cuối.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/database/db.js';

vi.mock('../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    req.user = { id: 'u-1', role: 'client' } as NonNullable<Request['user']>;
    next();
  },
  roleGuard:
    (...roles: string[]) =>
    (req: Request, res: Response, next: NextFunction) =>
      roles.includes(req.user!.role) ? next() : res.sendStatus(403),
}));

import { createNotificationsRouter } from '../../src/modules/notifications/presentation/notifications.routes.js';

interface FakeLog {
  id: string;
  createdAt: string;
  userId: string;
  eventType: string;
  channel: string;
  status: string;
  deletedAt: string | null;
}

const calls = { offset: [] as number[], fetch: [] as number[] };
let logs: FakeLog[];
let total: number;

/**
 * Db giả cho 2 query chạy song song của route:
 * - query đếm nhận `select({ n })` rồi `from().where()` là đã await được;
 * - query lấy trang đi tiếp `orderBy().offset().fetch()`.
 */
function fakeDb(): Db {
  const fake = {
    select: (columns?: Record<string, unknown>) => ({
      from: () => {
        if (columns && 'n' in columns) {
          return { where: () => Promise.resolve([{ n: total }]) };
        }
        return {
          where: () => ({
            orderBy: () => ({
              offset: (skip: number) => {
                calls.offset.push(skip);
                return {
                  fetch: (take: number) => {
                    calls.fetch.push(take);
                    return Promise.resolve(logs.slice(skip, skip + take));
                  },
                };
              },
            }),
          }),
        };
      },
    }),
  };
  return fake as unknown as Db;
}

function app() {
  const server = express();
  server.use(express.json());
  server.use(createNotificationsRouter(fakeDb()));
  server.use((err: { status?: number }, _req: Request, res: Response, _next: NextFunction) =>
    res.sendStatus(err.status ?? 500),
  );
  return server;
}

beforeEach(() => {
  calls.offset.length = 0;
  calls.fetch.length = 0;
  total = 137;
  logs = Array.from({ length: 20 }, (_, i) => ({
    id: `nl-${i}`,
    createdAt: `2026-12-${String(20 - i).padStart(2, '0')}T10:00:00.000Z`,
    userId: 'u-1',
    eventType: 'exercise_assigned',
    channel: 'email',
    status: 'sent',
    deletedAt: null,
  }));
});

describe('GET /notifications/logs — phân trang', () => {
  it('mặc định page 1, limit 20 và trả tổng số bản ghi', async () => {
    const res = await request(app()).get('/logs').expect(200);
    expect(res.body).toMatchObject({ total: 137, page: 1, limit: 20, hasMore: true });
    expect(res.body.logs).toHaveLength(20);
    expect(calls.offset).toEqual([0]);
    expect(calls.fetch).toEqual([20]);
  });

  it('tính offset từ page và limit', async () => {
    const res = await request(app()).get('/logs?page=3&limit=50').expect(200);
    expect(res.body).toMatchObject({ page: 3, limit: 50, total: 137 });
    expect(calls.offset).toEqual([100]);
    expect(calls.fetch).toEqual([50]);
  });

  it('báo hasMore=false ở trang cuối', async () => {
    total = 20;
    const res = await request(app()).get('/logs?page=1&limit=20').expect(200);
    expect(res.body.hasMore).toBe(false);
  });

  it('từ chối limit vượt trần thay vì kéo cả bảng log', async () => {
    await request(app()).get('/logs?limit=5000').expect(422);
    expect(calls.fetch).toEqual([]);
  });

  it('từ chối page không hợp lệ', async () => {
    await request(app()).get('/logs?page=0').expect(422);
  });
});
