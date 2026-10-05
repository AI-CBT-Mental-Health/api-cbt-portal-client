/**
 * Audit module — doc audit trail.
 *
 * CHI admin duoc xem toan bo. Supervisor duoc xem audit cua client
 * duoc giao cho minh. Audit KHONG chua noi dung lam sang (chi metadata),
 * nen doc ra cung an toan — nhung van la du lieu nhay cam ve hanh vi.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AuditService } from '../application/AuditService.js';

const listSchema = z.object({
  entity: z.string().max(64).optional(),
  entityId: z.string().max(64).optional(),
  actorId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export function createAuditRouter(dataSource: DataSource): Router {
  const router = Router();
  const service = new AuditService(dataSource);

  /** GET /api/v1/audit — supervisor + admin. */
  router.get(
    '/',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    validate({ query: listSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listSchema> }).validatedQuery;
      const rows = await service.list(q);
      res.json({ auditLogs: rows, count: rows.length });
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

  return router;
}
