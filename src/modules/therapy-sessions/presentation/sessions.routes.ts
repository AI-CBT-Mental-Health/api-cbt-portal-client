/**
 * Therapy sessions module — lich buoi hen + quy tac lap lai.
 *
 * Client chi xem lich cua chinh minh. Counselor nhieu chinh lich cua client
 * duoc giao. Ghi chu lam sang KHONG bao gio duoc ghi vao application log
 * (chi luu trong DB + audit chi ghi nguoi sua gi).
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { RecurringRule, TherapySession, User } from '../../../database/entities/index.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');

const SESSION_STATUSES = ['scheduled', 'proposed', 'completed', 'cancelled', 'no-show'] as const;

/**
 * `schedule.json` cua FE dung slug ngan lam `courseId` (`depression-cbt`) con
 * curriculum trong DB dung id day du (`curriculum-depression-001`). Seed giu
 * nguyen gia tri cu, nen moi route tra ra deu dich 1 chieu — FE chi can biet id
 * that, va `enrollmentContext` khong con phai ghep 2 he id bang tay.
 */
const FE_COURSE_ID_ALIASES: Record<string, string> = {
  'depression-cbt': 'curriculum-depression-001',
  'anxiety-cbt': 'curriculum-anxiety-001',
  'ptsd-cbt': 'curriculum-panic-ptsd-001',
};

function resolveCourseId(courseId: string | null | undefined): string | null {
  if (!courseId) return null;
  return FE_COURSE_ID_ALIASES[courseId] ?? courseId;
}

const listSchema = z.object({
  clientId: z.string().max(64).optional(),
  counselorId: z.string().max(64).optional(),
  status: z.enum(SESSION_STATUSES).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const createSchema = z.object({
  clientId: z.string().max(64).nullable().optional(),
  clientName: z.string().max(255).nullable().optional(),
  counselorId: z.string().max(64).nullable().optional(),
  courseId: z.string().max(64).nullable().optional(),
  sessionNumber: z.number().int().min(1).max(999).nullable().optional(),
  title: z.string().max(500).nullable().optional(),
  scheduledAt: z.coerce.date(),
  durationMin: z.number().int().min(5).max(480).default(50),
  type: z.string().max(32).default('video'),
  videoUrl: z.string().max(500).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
  recurringRuleId: z.string().max(64).nullable().optional(),
});

const updateSchema = z.object({
  sessionNumber: z.number().int().min(1).max(999).nullable().optional(),
  title: z.string().max(500).nullable().optional(),
  scheduledAt: z.coerce.date().optional(),
  durationMin: z.number().int().min(5).max(480).optional(),
  status: z.enum(SESSION_STATUSES).optional(),
  type: z.string().max(32).optional(),
  videoUrl: z.string().max(500).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
  counselorId: z.string().max(64).nullable().optional(),
});

/** Tao cac instance cho quy tac lap lai. */
function expandRecurrence(
  start: Date,
  rule: RecurringRule,
  limit = 60,
): Date[] {
  const dates: Date[] = [start];
  const interval = Math.max(1, rule.interval);
  const count = Math.min(rule.count ?? limit, limit);
  const exceptions = new Set(rule.exceptions ?? []);
  const stepMs =
    rule.frequency === 'daily'
      ? 24 * 60 * 60 * 1000
      : rule.frequency === 'weekly'
        ? 7 * 24 * 60 * 60 * 1000
        : 30 * 24 * 60 * 60 * 1000;

  let cursor = start;
  for (let i = 1; i < count; i += 1) {
    cursor = new Date(cursor.getTime() + stepMs * interval);
    if (rule.endDate && cursor.toISOString().slice(0, 10) > rule.endDate) break;
    const key = cursor.toISOString().slice(0, 10);
    if (exceptions.has(key)) continue;
    dates.push(cursor);
  }
  return dates;
}

export function createTherapySessionsRouter(dataSource: DataSource): Router {
  const router = Router();
  const sessionRepo = dataSource.getRepository(TherapySession);
  const ruleRepo = dataSource.getRepository(RecurringRule);
  const userRepo = dataSource.getRepository(User);
  const audit = new AuditService(dataSource);

  /** GET /api/v1/schedule/sessions. */
  router.get(
    '/sessions',
    requireAuth,
    ALL_ROLES,
    validate({ query: listSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listSchema> }).validatedQuery;

      // Client chi duoc xem lich cua chinh minh.
      if (req.user!.role === 'client') {
        q.clientId = req.user!.id;
      }

      const where: Record<string, unknown> = {};
      if (q.clientId) where.clientId = q.clientId;
      if (q.counselorId) where.counselorId = q.counselorId;
      if (q.status) where.status = q.status;

      const qb = sessionRepo.createQueryBuilder('s');
      if (q.clientId) qb.andWhere('s.client_id = :clientId', { clientId: q.clientId });
      if (q.counselorId) qb.andWhere('s.counselor_id = :counselorId', { counselorId: q.counselorId });
      if (q.status) qb.andWhere('s.status = :status', { status: q.status });
      if (q.from) qb.andWhere('s.scheduled_at >= :from', { from: q.from });
      if (q.to) qb.andWhere('s.scheduled_at <= :to', { to: q.to });

      const sessions = await qb
        .orderBy('s.scheduled_at', 'ASC')
        .take(q.limit)
        .getMany();

      res.json({ sessions: sessions.map((s) => ({ ...s, courseId: resolveCourseId(s.courseId) })) });
    }),
  );

  /** GET /api/v1/schedule/recurring-rules. */
  router.get(
    '/recurring-rules',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (_req, res) => {
      const recurringRules = await ruleRepo.find();
      res.json({ recurringRules });
    }),
  );

  /** POST /api/v1/schedule/sessions — dat lich moi (co the lap lai). */
  router.post(
    '/sessions',
    requireAuth,
    COUNSELOR_UP,
    validate({ body: createSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createSchema>;

      if (body.clientId && !(await userRepo.exists({ where: { id: body.clientId } }))) {
        throw AppError.notFound('client');
      }
      if (body.counselorId && !(await userRepo.exists({ where: { id: body.counselorId } }))) {
        throw AppError.notFound('counselor');
      }

      const rule = body.recurringRuleId
        ? await ruleRepo.findOneBy({ id: body.recurringRuleId })
        : null;

      const dates = rule ? expandRecurrence(body.scheduledAt, rule) : [body.scheduledAt];
      const baseId = `ses-${Date.now()}`;

      const rows = dates.map((scheduledAt, index) =>
        sessionRepo.create({
          id: dates.length === 1 ? baseId : `${baseId}-${index + 1}`,
          clientId: body.clientId ?? null,
          clientName: body.clientName ?? null,
          counselorId: body.counselorId ?? req.user?.id ?? null,
          courseId: body.courseId ?? null,
          sessionNumber: body.sessionNumber ?? null,
          title: body.title ?? null,
          scheduledAt,
          durationMin: body.durationMin,
          status: 'scheduled' as const,
          type: body.type,
          videoUrl: body.videoUrl ?? null,
          notes: body.notes ?? null,
          recurringRuleId: body.recurringRuleId ?? null,
        }),
      );

      const saved = await sessionRepo.save(rows);

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'therapy_session',
        entityId: saved[0]?.id ?? baseId,
        metadata: { count: saved.length, recurring: Boolean(rule) },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json({
        sessions: saved.map((s) => ({ ...s, courseId: resolveCourseId(s.courseId) })),
      });
    }),
  );

  /** PATCH /api/v1/schedule/sessions/:id — chinh lich (doi gio, huy, hoan thanh). */
  router.patch(
    '/sessions/:id',
    requireAuth,
    COUNSELOR_UP,
    validate({ body: updateSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof updateSchema>;

      const existing = await sessionRepo.findOneBy({ id });
      if (!existing) throw AppError.notFound('session');

      if (Object.keys(body).length === 0) {
        throw AppError.validation({}, 'Khong co truong nao de cap nhat');
      }

      // Chi cho doi counselor giao — clientId/scheduledAt khoa theo buoi da gui.
      // `courseId` dich slug cua FE sang id curriculum that truoc khi ghi.
      const patch: Record<string, unknown> = { ...body };
      if (patch.courseId !== undefined) {
        patch.courseId = resolveCourseId(patch.courseId as string | null);
      }
      await sessionRepo.update({ id }, patch);
      const updated = await sessionRepo.findOneBy({ id });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'update',
        entity: 'therapy_session',
        entityId: id,
        metadata: {
          fields: Object.keys(body),
          statusFrom: existing.status,
          statusTo: body.status ?? existing.status,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.json(updated);
    }),
  );

  /** DELETE /api/v1/schedule/sessions/:id — huy lich. */
  router.delete(
    '/sessions/:id',
    requireAuth,
    COUNSELOR_UP,
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const existing = await sessionRepo.findOneBy({ id });
      if (!existing) throw AppError.notFound('session');

      // Soft delete — lich da gui cho client nen khong xoa hanh.
      await sessionRepo.softDelete({ id });
      await sessionRepo.update({ id }, { status: 'cancelled' } as never);

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'delete',
        entity: 'therapy_session',
        entityId: id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(204).send();
    }),
  );

  return router;
}
