/**
 * Exercises — bai tap (homework) gan cho benh nhan.
 *
 * Client chi thay/nop bai cua chinh minh; counselor thay bai da gan cho
 * benh nhan minh phu trach. `answer` la duieu lam sang nen khong ghi vao log.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { Exercise, User } from '../../../database/entities/index.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');

const listSchema = z.object({
  clientId: z.string().max(64).optional(),
  status: z.enum(['assigned', 'in_progress', 'submitted', 'graded']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const createSchema = z.object({
  clientId: z.string().min(1).max(64),
  title: z.string().min(1).max(500),
  description: z.string().max(2000).nullable().optional(),
  dueDate: z.string().max(40).nullable().optional(),
  sessionId: z.string().max(64).nullable().optional(),
});

const submitSchema = z.object({
  answer: z.record(z.string(), z.unknown()),
});

const gradeSchema = z.object({
  score: z.number().int().min(0).max(100),
  feedback: z.string().max(2000).nullable().optional(),
});

export function createExercisesRouter(dataSource: DataSource): Router {
  const router = Router();
  const repo = dataSource.getRepository(Exercise);
  const userRepo = dataSource.getRepository(User);
  const audit = new AuditService(dataSource);

  /** GET /api/v1/exercises — client chi thay bai cua chinh minh. */
  router.get(
    '/',
    requireAuth,
    ALL_ROLES,
    validate({ query: listSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listSchema> }).validatedQuery;

      const where: Record<string, unknown> = {};
      // Client khong the xem bai cua nguoi khac — ep clientId = chinh minh.
      if (req.user!.role === 'client') {
        where.clientId = req.user!.id;
      } else if (q.clientId) {
        where.clientId = q.clientId;
      }
      if (q.status) where.status = q.status;

      const rows = await repo.find({
        where: where as never,
        order: { createdAt: 'DESC' },
        take: q.limit,
      } as never);

      // Gắn `sessionNumber` (số buổi trong curriculum) để FE hiển thị "Buổi X"
      // mà không phải tự resolve từ `sessionId`. Query 1 lần tới
      // `curriculum_sessions` cho tất cả sessionId xuất hiện trong `rows`
      // thay vì N+1. Trả về `sessionNumber: number | null` — null khi row
      // không có sessionId hoặc session đã bị soft-delete.
      const sessionIds = Array.from(
        new Set(
          rows
            .map((r) => (typeof r.sessionId === 'string' ? r.sessionId : null))
            .filter((v): v is string => typeof v === 'string' && v.length > 0),
        ),
      );
      const sessionRepo = dataSource.getRepository('curriculum_sessions');
      const sessionRows = sessionIds.length
        ? await sessionRepo.find({
            where: sessionIds.map((id) => ({ id })),
            withDeleted: false,
          })
        : [];
      const sessionNumberById = new Map<string, number>(
        sessionRows.map((s) => [s.id as string, s.number as number]),
      );

      const exercises = rows.map((row) => ({
        ...row,
        sessionNumber: row.sessionId
          ? (sessionNumberById.get(row.sessionId) ?? null)
          : null,
      }));

      res.json({ exercises });
    }),
  );

  /** POST /api/v1/exercises — counselor gan bai tap. */
  router.post(
    '/',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ body: createSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createSchema>;
      if (!(await userRepo.exists({ where: { id: body.clientId } }))) {
        throw AppError.notFound('client');
      }

      const saved = await repo.save(
        repo.create({
          id: `ex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          clientId: body.clientId,
          counselorId: req.user?.id ?? null,
          title: body.title,
          description: body.description ?? null,
          dueDate: body.dueDate ?? null,
          sessionId: body.sessionId ?? null,
          status: 'assigned',
          submittedAt: null,
          answer: null,
          gradeScore: null,
          gradeFeedback: null,
          gradedById: null,
        }),
      );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'exercise',
        entityId: saved.id,
        metadata: { clientId: body.clientId },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json(saved);
    }),
  );

  /** POST /api/v1/exercises/:id/submit — benh nhan nop bai. */
  router.post(
    '/:id/submit',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: submitSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof submitSchema>;

      const exercise = await repo.findOneBy({ id });
      if (!exercise) throw AppError.notFound('exercise');
      if (req.user!.role === 'client' && exercise.clientId !== req.user!.id) {
        throw AppError.forbidden('Ban chi duoc nop bai cua chinh minh');
      }

      // Dung `save` thay vi `update`: cot `answer` la simple-json, kieu cua
      // `QueryDeepPartialEntity` khong chap nhan `Record<string, unknown>`.
      exercise.answer = body.answer;
      exercise.status = 'submitted';
      exercise.submittedAt = new Date();
      await repo.save(exercise);

      res.json(exercise);
    }),
  );

  /** POST /api/v1/exercises/:id/grade — counselor cham bai. */
  router.post(
    '/:id/grade',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ body: gradeSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof gradeSchema>;

      const exercise = await repo.findOneBy({ id });
      if (!exercise) throw AppError.notFound('exercise');

      await repo.update(
        { id },
        {
          gradeScore: body.score,
          gradeFeedback: body.feedback ?? null,
          gradedById: req.user?.id ?? null,
          status: 'graded',
        },
      );

      const updated = await repo.findOneBy({ id });
      res.json(updated);
    }),
  );

  return router;
}
