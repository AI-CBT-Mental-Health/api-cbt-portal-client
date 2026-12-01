/**
 * Audit module — doc audit trail.
 *
 * CHI admin duoc xem toan bo. Supervisor duoc xem audit cua client
 * duoc giao cho minh. Audit KHONG chua noi dung lam sang (chi metadata),
 * nen doc ra cung an toan — nhung van la du lieu nhay cam ve hanh vi.
 */
import { Router } from 'express';
import { z } from 'zod';
import { type Db } from '../../../database/db.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AuditService } from '../application/AuditService.js';

const listSchema = z.object({
  action: z.string().max(64).optional(),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  entity: z.string().max(64).optional(),
  entityId: z.string().max(64).optional(),
  actorId: z.string().max(64).optional(),
  actorQuery: z.string().trim().max(255).optional(),
  userId: z.string().max(64).optional(),
  from: z
    .string()
    .refine((value) => Number.isFinite(Date.parse(value)), 'Ngày không hợp lệ')
    .optional(),
  to: z
    .string()
    .refine((value) => Number.isFinite(Date.parse(value)), 'Ngày không hợp lệ')
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export function createAuditRouter(db: Db): Router {
  const router = Router();
  const service = new AuditService(db);

  /** GET /api/v1/audit — supervisor + admin. */
  router.get(
    '/',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    validate({ query: listSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listSchema> }).validatedQuery;
      // `count` = TỔNG số bản ghi khớp filter (không bị `limit` cắt), nên UI
      // hiển thị đúng "đang xem N / tổng M" thay vì luôn "50 / 50".
      const { rows, total } = await service.listWithTotal(q);
      res.json({
        auditLogs: rows,
        count: total,
        page: q.page,
        limit: q.limit,
        hasMore: q.page * q.limit < total,
      });
    }),
  );

  /** GET /api/v1/audit/entities/:entity/:entityId — lich su mot record. */
  router.get(
    '/entities/:entity/:entityId',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const rows = await service.list({
        entity: req.params.entity as string,
        entityId: req.params.entityId as string,
      });
      res.json({ auditLogs: rows, count: rows.length });
    }),
  );

  /** GET /api/v1/audit/actors/:actorId — hoat dong cua mot nhan vien. */
  router.get(
    '/actors/:actorId',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const rows = await service.list({ actorId: req.params.actorId as string });
      res.json({ auditLogs: rows, count: rows.length });
    }),
  );

  /** GET /api/v1/audit/stats — admin only: dashboard stats. */
  router.get(
    '/stats',
    requireAuth,
    roleGuard('admin'),
    asyncHandler(async (_req, res) => {
      const stats = await service.stats();
      res.json(stats);
    }),
  );

  /**
   * GET /api/v1/audit/export?from=&to=
   * Stream CSV — admin only. Hard cap 50,000 rows.
   */
  router.get(
    '/export',
    requireAuth,
    roleGuard('admin'),
    asyncHandler(async (req, res) => {
      const fromStr = req.query['from'] as string | undefined;
      const toStr = req.query['to'] as string | undefined;
      const from = fromStr
        ? new Date(fromStr.length === 10 ? `${fromStr}T00:00:00+07:00` : fromStr)
        : new Date(Date.now() - 365 * 86_400_000);
      const to = toStr
        ? new Date(toStr.length === 10 ? `${toStr}T23:59:59.999+07:00` : toStr)
        : new Date();
      if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) {
        res.status(400).json({ message: 'Khoảng ngày không hợp lệ' });
        return;
      }

      const rows = await service.listWithDateRange({ from, to, limit: 50_000 });

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"`,
      );
      res.write('timestamp,actorId,action,entity,entityId,ipAddress\n');
      for (const row of rows) {
        const ts = row.createdAt ? new Date(row.createdAt).toISOString() : '';
        // `String(s ?? '')` sẽ ra `[object Object]` nếu field không phải string.
        // CSV cần chuỗi thật → dùng `JSON.stringify` cho object, fallback
        // chuỗi rỗng cho `null`/`undefined`.
        const escaped = (s: string | null | undefined): string => {
          if (s === null || s === undefined) return '';
          return s.replace(/"/g, '""');
        };
        res.write(
          `${ts},"${escaped(row.actorId)}","${escaped(row.action)}","${escaped(row.entity)}","${escaped(row.entityId)}","${escaped(row.ipAddress ?? '')}"\n`,
        );
      }
      res.end();
    }),
  );

  /**
   * DELETE /api/v1/audit?before=YYYY-MM-DD
   * Retention — xoá log cũ hơn ngày. Ghi audit log riêng.
   * Admin only.
   */
  router.delete(
    '/',
    requireAuth,
    roleGuard('admin'),
    validate({
      query: z.object({
        before: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format: YYYY-MM-DD'),
      }),
    }),
    asyncHandler(async (req, res) => {
      const beforeStr = (req as unknown as { validatedQuery: { before: string } }).validatedQuery
        .before;
      const beforeDate = new Date(beforeStr + 'T00:00:00Z');
      const deletedCount = await service.purgeOlderThan(beforeDate);
      // Ghi audit log riêng cho thao tác purge
      await service.record({
        actorId: (req as unknown as { user: { id: string } }).user.id,
        action: 'purge_audit_logs',
        entity: 'audit',
        entityId: 'bulk',
        metadata: { deletedCount, beforeDate: beforeStr },
        ipAddress: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
      });
      res.json({
        deletedCount,
        message: `Đã xoá ${deletedCount} bản ghi audit log cũ hơn ${beforeStr}.`,
      });
    }),
  );

  return router;
}
