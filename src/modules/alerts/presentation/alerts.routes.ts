/**
 * Alerts module — canh báo an toàn.
 *
 * Nguồn sinh alert:
 * 1. Crisis detector (severity medium/high) từ `POST /crisis/detect`.
 * 2. Counselor/therapist tạo thủ công khi gặp client.
 * 3. Triage supervisor: acknowledge → resolve / dismiss.
 *
 * CHỈ supervisor + admin được gán người xử lý. Counselor chỉ đọc + tạo.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Route giờ chỉ còn validate → gọi `AlertService` → trả DTO. Trước đây chứa
 * luôn `createQueryBuilder().getRawMany()` và business rule triage. Xem
 * `AlertService.ts` cho bảng ánh xạ đầy đủ hành vi TypeORM → Drizzle.
 *
 * ## Hợp đồng response không đổi
 *
 * - `assignedToId` giữ nguyên tên dù cột DB là `assigned_to`.
 * - Timestamp (`createdAt`/`triggeredAt`/`resolvedAt`) là **chuỗi ISO** thay
 *   vì `Date` — `res.json()` vốn đã serialize `Date` ra ISO nên client không
 *   đổi gì.
 */
import { Router } from 'express';
import { z } from 'zod';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { decodeCursor } from '../../../core/http/cursor.js';
import { ALERT_CURSOR_SCOPE } from '../application/AlertService.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { AlertService } from '../application/AlertService.js';
import { ALERT_SCOPES } from '../domain/alertScope.js';
import { RISK_LEVELS } from '../../../config/constants.js';

const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');
const TRIAGE = roleGuard('supervisor', 'admin');

const createSchema = z.object({
  clientId: z.string().max(64).nullable().optional(),
  counselorId: z.string().max(64).nullable().optional(),
  severity: z.enum(['low', 'medium', 'high']).default('medium'),
  type: z.string().max(32).default('crisis'),
  title: z.string().min(1).max(500),
  description: z.string().max(2000).nullable().optional(),
  triggeredAt: z.coerce.date().nullable().optional(),
  assignedToId: z.string().max(64).nullable().optional(),
});

const listSchema = z.object({
  search: z.string().max(200).optional(),
  status: z.enum(['pending', 'acknowledged', 'resolved', 'dismissed']).optional(),
  severity: z.enum(['low', 'medium', 'high']).optional(),
  clientId: z.string().max(64).optional(),
  assignedToId: z.string().max(64).optional(),
  /**
   * `clinical` = bỏ các alert chỉ là bản sao thông báo của luồng yêu cầu kết
   * nối (đã có màn hình riêng). Dùng cho hàng đợi triage của supervisor.
   */
  scope: z.enum(ALERT_SCOPES).default('all'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /**
   * Cursor keyset (base64url) — xem `core/http/cursor.ts`.
   *
   * Cursor hỏng → `decodeCursor` trả `null` → coi như lấy trang đầu, không
   * ném lỗi 400 (người dùng bấm "tải lại" sẽ tự về trang đầu).
   */
  cursor: z.string().max(512).optional(),
});

/** Query của `GET /alerts/stats/triage` — scope phải khớp danh sách đang xem. */
const statsSchema = z.object({
  scope: z.enum(ALERT_SCOPES).default('all'),
});

const triageSchema = z.object({
  status: z.enum(['pending', 'acknowledged', 'resolved', 'dismissed']),
  resolutionNotes: z.string().max(2000).nullable().optional(),
  assignedToId: z.string().max(64).nullable().optional(),
});

export function createAlertsRouter(db: Db): Router {
  const router = Router();
  const service = new AlertService(db);
  const audit = new DrizzleAuditService(db);

  /**
   * GET /api/v1/alerts/stats/triage — đếm nhanh theo trạng thái.
   *
   * Đăng ký **trước** `GET /:id` để không bị route param bắt mất. Thực ra
   * `/:id` chỉ match 1 segment nên `/stats/triage` (2 segment) không đụng —
   * nhưng đặt trước vẫn đúng nguyên tắc "route tĩnh trước route động" và
   * giúp người đọc khỏi phải suy luận.
   *
   * `?scope=clinical` → đếm đúng tập alert mà hàng đợi triage hiển thị.
   */
  router.get(
    '/stats/triage',
    requireAuth,
    TRIAGE,
    validate({ query: statsSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof statsSchema> }).validatedQuery;
      const stats = await service.stats(q.scope);
      res.json({ ...stats, riskLevels: RISK_LEVELS });
    }),
  );

  /**
   * GET /api/v1/alerts — danh sách, lọc theo trạng thái/mức độ.
   *
   * Cursor pagination: trả `nextCursor` (null = đã hết). FE dùng
   * `useInfiniteQuery` để nối trang khi cuộn.
   *
   * `?scope=clinical` → chỉ cảnh báo an toàn, bỏ các bản sao thông báo của
   * luồng yêu cầu kết nối (xem `domain/alertScope.ts`).
   */
  router.get(
    '/',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    validate({ query: listSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listSchema> }).validatedQuery;

      const page = await service.list({
        search: q.search,
        status: q.status,
        severity: q.severity,
        clientId: q.clientId,
        assignedToId: q.assignedToId,
        scope: q.scope,
        limit: q.limit,
        cursor: decodeCursor(q.cursor, ALERT_CURSOR_SCOPE),
      });

      res.json({ alerts: page.items, nextCursor: page.nextCursor });
    }),
  );

  /** GET /api/v1/alerts/:id — chi tiết một alert. */
  router.get(
    '/:id',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const alert = await service.getById(id);
      if (!alert) throw AppError.notFound('alert');
      res.json(alert);
    }),
  );

  /** POST /api/v1/alerts — tạo cảnh báo thủ công. */
  router.post(
    '/',
    requireAuth,
    COUNSELOR_UP,
    validate({ body: createSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createSchema>;

      const created = await service.create({
        clientId: body.clientId ?? null,
        counselorId: body.counselorId ?? req.user?.id ?? null,
        severity: body.severity,
        type: body.type,
        title: body.title,
        description: body.description ?? null,
        // `z.coerce.date()` cho `Date` → service nhận chuỗi ISO.
        triggeredAt: body.triggeredAt ? body.triggeredAt.toISOString() : null,
        assignedToId: body.assignedToId ?? null,
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'alert',
        entityId: created.id,
        metadata: {
          severity: created.severity,
          type: created.type,
          clientId: created.clientId,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json(created);
    }),
  );

  /**
   * PATCH /api/v1/alerts/:id — triage.
   * `resolved`/`dismissed` bắt buộc có `resolutionNotes` (kiểm tra trong service).
   */
  router.patch(
    '/:id',
    requireAuth,
    TRIAGE,
    validate({ body: triageSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof triageSchema>;

      // Lấy trạng thái cũ **trước** khi sửa để audit log ghi được `from`.
      const existing = await service.getById(id);
      if (!existing) throw AppError.notFound('alert');

      const updated = await service.triage(id, {
        status: body.status,
        resolutionNotes: body.resolutionNotes,
        assignedToId: body.assignedToId,
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'triage',
        entity: 'alert',
        entityId: id,
        metadata: { from: existing.status, to: body.status },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.json(updated);
    }),
  );

  return router;
}
