import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { Db } from '../../../src/database/db.js';
const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../src/core/cache/index.js', () => ({ cachedRead: mocks.read }));
vi.mock('../../../src/modules/auth/presentation/middleware.js', () => ({
  requireAuth: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: 'a1', role: 'admin' } as express.Request['user'];
    next();
  },
  roleGuard: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
    next(),
}));
import { createAdminReportsRouter } from '../../../src/modules/admin/presentation/adminReports.routes.js';
describe('aggregate reports cache', () => {
  it('serves an authorized actor-scoped cached report without running SQL', async () => {
    const report = { kpis: { totalUsers: 12 }, growth6m: [] };
    mocks.read.mockResolvedValue({ data: report, hit: true });
    const response = await request(express().use(createAdminReportsRouter({} as Db))).get(
      '/analytics',
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual(report);
    expect(mocks.read).toHaveBeenCalledWith(
      'v1:reports:admin:a1:analytics',
      expect.any(Function),
      30,
    );
  });
});
