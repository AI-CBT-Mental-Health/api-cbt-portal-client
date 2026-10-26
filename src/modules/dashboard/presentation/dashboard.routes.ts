/**
 * Dashboard module — số liệu tổng hợp cho từng role.
 *
 * Mỗi endpoint trả payload riêng cho từng vai trò để frontend không phải
 * tính lại chỉ số ở client.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Route giờ chỉ validate → gọi `DashboardService` → trả DTO. Trước đây chứa
 * luôn `createQueryBuilder().getMany()`, `relations: { user: true }` và
 * 2 hàm thuần (`severityDistribution`, `buildPhqTrend`). Xem
 * `DashboardService.ts` cho bảng ánh xạ đầy đủ hành vi TypeORM → Drizzle.
 *
 * ## Hợp đồng response không đổi
 *
 * - `clientDashboard` chỉ trả **chính mình** — không nhận `:id`. Bệnh nhân
 *   không được xem dữ liệu của người khác (bảo mật).
 * - `therapistDashboard` chỉ trả client được giao cho counselor hiện tại.
 * - Counselor chỉ được client liên hệ qua chat nội bộ → **không** trả
 *   `email`/`phone`/`avatar`/`responseTime`/`location` cho client.
 * - Timestamp là chuỗi ISO (Drizzle trả string cho `datetime2`).
 */
import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { type Db } from '../../../database/db.js';
import { DashboardService } from '../application/DashboardService.js';

const rangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export function createDashboardRouter(db: Db): Router {
  const router = Router();
  const service = new DashboardService(db);

  /** GET /api/v1/dashboard/stats — chỉ số public của hệ thống. */
  router.get(
    '/stats',
    asyncHandler(async (_req, res) => {
      const stats = await service.platformStats();
      res.json({ stats });
    }),
  );

  /**
   * GET /api/v1/dashboard/client — client tự xem dữ liệu của chính mình.
   * KHÔNG nhận `:id` — bệnh nhân không được xem dữ liệu của người khác.
   */
  router.get(
    '/client',
    requireAuth,
    roleGuard('client'),
    asyncHandler(async (req, res) => {
      const data = await service.clientDashboard(req.user!.id);
      res.json(data);
    }),
  );

  /**
   * GET /api/v1/dashboard/therapist — counselor xem danh sách client được giao.
   * Không nhận `:id` — counselor không xem được của counselor khác.
   */
  router.get(
    '/therapist',
    requireAuth,
    roleGuard('therapist'),
    asyncHandler(async (req, res) => {
      const data = await service.therapistDashboard(req.user!.id);
      res.json(data);
    }),
  );

  /** GET /api/v1/dashboard/supervisor — tổng quan toàn hệ thống + triage. */
  router.get(
    '/supervisor',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    validate({ query: rangeSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof rangeSchema> }).validatedQuery;
      const data = await service.supervisorDashboard({
        from: q.from?.toISOString(),
        to: q.to?.toISOString(),
      });
      res.json(data);
    }),
  );

  /** GET /api/v1/dashboard/client/:id — supervisor/admin/therapist xem chi tiết 1 client. */
  router.get(
    '/client/:id',
    requireAuth,
    roleGuard('supervisor', 'admin', 'therapist'),
    asyncHandler(async (req, res) => {
      const data = await service.clientDetail(req.params.id as string);
      res.json(data);
    }),
  );

  /** GET /api/v1/dashboard/cohorts — phân bố mức độ + quiz (admin). */
  router.get(
    '/cohorts',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    asyncHandler(async (_req, res) => {
      const data = await service.cohorts();
      res.json(data);
    }),
  );

  return router;
}
