/**
 * Alerts module — canh bao an toan.
 *
 * Nguon sinh alert:
 * 1. Crisis detector (severity medium/high) tu `POST /crisis/detect`.
 * 2. Counselor/therapist tao thu cong khi gap client.
 * 3. Triage supervisor: acknowledge -> resolve / dismiss.
 *
 * CHI supervisor + admin duoc gan nguoi xu ly. Counselor chi doc + tao.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { Alert, User } from '../../../database/entities/index.js';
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
  status: z.enum(['pending', 'acknowledged', 'resolved', 'dismissed']).optional(),
  severity: z.enum(['low', 'medium', 'high']).optional(),
  clientId: z.string().max(64).optional(),
  assignedToId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const triageSchema = z.object({
  status: z.enum(['pending', 'acknowledged', 'resolved', 'dismissed']),
  resolutionNotes: z.string().max(2000).nullable().optional(),
  assignedToId: z.string().max(64).nullable().optional(),
});

export function createAlertsRouter(dataSource: DataSource): Router {
  const router = Router();
  const alertRepo = dataSource.getRepository(Alert);
  const userRepo = dataSource.getRepository(User);
  const audit = new AuditService(dataSource);

  /** GET /api/v1/alerts — danh sach, co loc theo trang thai/muc do. */
  router.get(
    '/',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    validate({ query: listSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listSchema> }).validatedQuery;

      const where: Record<string, unknown> = {};
      if (q.status) where.status = q.status;
      if (q.severity) where.severity = q.severity;
      if (q.clientId) where.clientId = q.clientId;
      if (q.assignedToId) where.assignedToId = q.assignedToId;

      const alerts = await alertRepo.find({
        where: where as never,
        order: { createdAt: 'DESC' },
        take: q.limit,
      } as never);

      res.json({ alerts });
    }),
  );

  /** GET /api/v1/alerts/:id — chi tiet mot alert. */
  router.get(
    '/:id',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const alert = await alertRepo.findOneBy({ id: req.params.id as string });
      if (!alert) throw AppError.notFound('alert');
      res.json(alert);
    }),
  );

  /** POST /api/v1/alerts — tao canh bao thu cong. */
  router.post(
    '/',
    requireAuth,
    COUNSELOR_UP,
    validate({ body: createSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createSchema>;

      if (body.clientId && !(await userRepo.exists({ where: { id: body.clientId } }))) {
        throw AppError.notFound('client');
      }

      const saved = await alertRepo.save(
        alertRepo.create({
          id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          clientId: body.clientId ?? null,
          counselorId: body.counselorId ?? req.user?.id ?? null,
          severity: body.severity,
          type: body.type,
          title: body.title,
          description: body.description ?? null,
          triggeredAt: body.triggeredAt ?? new Date(),
          status: 'pending',
          assignedToId: body.assignedToId ?? null,
        }),
      );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'alert',
        entityId: saved.id,
        metadata: { severity: saved.severity, type: saved.type, clientId: saved.clientId },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json(saved);
    }),
  );

  /**
   * PATCH /api/v1/alerts/:id — triage.
   * `resolved`/`dismissed` bat buoc gan assignedTo + resolutionNotes de
   * co ai do chiu trach nhiem.
   */
  router.patch(
    '/:id',
    requireAuth,
    TRIAGE,
    validate({ body: triageSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof triageSchema>;

      const existing = await alertRepo.findOneBy({ id });
      if (!existing) throw AppError.notFound('alert');

      if ((body.status === 'resolved' || body.status === 'dismissed') && !body.resolutionNotes) {
        throw AppError.validation(
          [{ field: 'resolutionNotes', message: 'Can ghi chu giai quyet khi dong alert' }],
          'Thieu resolutionNotes khi dong alert',
        );
      }

      const patch: Record<string, unknown> = { status: body.status };
      if (body.resolutionNotes !== undefined) patch.resolutionNotes = body.resolutionNotes;
      if (body.assignedToId !== undefined) patch.assignedToId = body.assignedToId;
      if (body.status === 'resolved' || body.status === 'dismissed') {
        patch.resolvedAt = new Date();
      }

      await alertRepo.update({ id }, patch as never);
      const updated = await alertRepo.findOneBy({ id });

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

  /** GET /api/v1/alerts/stats/triage — dem nhanh theo trang thai. */
  router.get(
    '/stats/triage',
    requireAuth,
    TRIAGE,
    asyncHandler(async (_req, res) => {
      const rows = await alertRepo
        .createQueryBuilder('a')
        .select('a.status', 'status')
        .addSelect('COUNT(*)', 'count')
        .groupBy('a.status')
        .getRawMany<{ status: string; count: string }>();

      const bySeverity = await alertRepo
        .createQueryBuilder('a')
        .select('a.severity', 'severity')
        .addSelect('COUNT(*)', 'count')
        .groupBy('a.severity')
        .getRawMany<{ severity: string; count: string }>();

      res.json({
        byStatus: Object.fromEntries(rows.map((r) => [r.status, Number(r.count)])),
        bySeverity: Object.fromEntries(bySeverity.map((r) => [r.severity, Number(r.count)])),
        riskLevels: RISK_LEVELS,
      });
    }),
  );

  return router;
}
