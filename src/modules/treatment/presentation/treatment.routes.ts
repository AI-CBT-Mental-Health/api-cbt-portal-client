/**
 * Treatment module — curricula, sessions, enrollments.
 *
 * Curriculum khong chua bai tap soan san: Provider Guide quy dinh bai tap
 * phu thuoc benh nhan va do bac si quyet dinh o tung buoi. `nextSessionAfter()`
 * chi xac dinh buoi ke tiep, KHONG gan bai tap.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import {
  CurriculumSession,
  CurriculumTemplate,
  Enrollment,
  HandoutSubmission,
  TreatmentCurriculum,
  User,
} from '../../../database/entities/index.js';
import {
  calculateCurriculumProgress,
  nextSessionAfter,
  recommendCurricula,
  recommendSessionCount,
  type Curriculum as CurriculumShape,
} from '../domain/curriculum.js';
import {
  cachedRead,
  cacheInvalidate,
  queryHash,
} from '../../../core/cache/index.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');

const listSchema = z.object({
  counselorId: z.string().max(64).optional(),
  /** `mine=true` — chỉ curriculum do tham vấn viên đang đăng nhập soạn. */
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/**
 * `schedule.json` / `quiz-assignments.json` của FE từng dùng slug ngắn làm
 * `courseId` (`depression-cbt`) trong khi `curricula.json` dùng id đầy đủ
 * (`curriculum-depression-001`). Seed giữ nguyên giá trị trong cột nên hai hệ
 * id vẫn còn lẫn lộn trong DB. Module `therapy-sessions` da co helper
 * `resolveCourseId` de dich 1 chieu, nen module nay khong can nua.
 */

const recommendSchema = z.object({
  clientId: z.string().max(64).optional(),
  phq9Score: z.coerce.number().int().min(0).max(27).optional(),
  populations: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : (v ?? []))),
  specialtyNeeded: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : (v ?? []))),
  preferredFormat: z.string().max(32).optional(),
  hasCrisis: z.coerce.boolean().default(false),
  limit: z.coerce.number().int().min(1).max(10).default(3),
});

const createSchema = z.object({
  title: z.string().min(1).max(500),
  shortTitle: z.string().max(255).nullable().optional(),
  summary: z.string().max(4000).nullable().optional(),
  targetSpecialty: z.array(z.string().max(200)).default([]),
  minSeverity: z.string().max(32).default('mild'),
  maxSeverity: z.string().max(32).default('severe'),
  populationSuitability: z.array(z.string().max(200)).default([]),
  sessionDurationMin: z.number().int().min(5).max(240).default(50),
  format: z.string().max(32).default('video'),
  techniques: z.array(z.string().max(200)).default([]),
  source: z.string().max(500).nullable().optional(),
  sessions: z
    .array(
      z.object({
        number: z.number().int().min(1),
        title: z.string().min(1).max(500),
        durationMin: z.number().int().min(5).max(240).nullable().optional(),
        objectives: z.array(z.string().max(1000)).default([]),
        agenda: z.array(z.string().max(1000)).default([]),
      }),
    )
    .min(1),
});

const updateSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  shortTitle: z.string().max(255).nullable().optional(),
  summary: z.string().max(4000).nullable().optional(),
  targetSpecialty: z.array(z.string().max(200)).optional(),
  minSeverity: z.string().max(32).optional(),
  maxSeverity: z.string().max(32).optional(),
  populationSuitability: z.array(z.string().max(200)).optional(),
  sessionDurationMin: z.number().int().min(5).max(240).optional(),
  format: z.string().max(32).optional(),
  techniques: z.array(z.string().max(200)).optional(),
  source: z.string().max(500).nullable().optional(),
  sessions: z
    .array(
      z.object({
        number: z.number().int().min(1),
        title: z.string().min(1).max(500),
        durationMin: z.number().int().min(5).max(240).nullable().optional(),
        objectives: z.array(z.string().max(1000)).default([]),
        agenda: z.array(z.string().max(1000)).default([]),
      }),
    )
    .min(1)
    .optional(),
});

const enrollSchema = z.object({
  curriculumId: z.string().min(1).max(64),
  clientId: z.string().min(1).max(64),
  counselorId: z.string().max(64).nullable().optional(),
});

export function createTreatmentRouter(dataSource: DataSource): Router {
  const router = Router();
  const curriculumRepo = dataSource.getRepository(TreatmentCurriculum);
  const sessionRepo = dataSource.getRepository(CurriculumSession);
  const templateRepo = dataSource.getRepository(CurriculumTemplate);
  const enrollmentRepo = dataSource.getRepository(Enrollment);
  const submissionRepo = dataSource.getRepository(HandoutSubmission);
  const userRepo = dataSource.getRepository(User);
  const audit = new AuditService(dataSource);

  const toShape = (c: TreatmentCurriculum): CurriculumShape => ({
    id: c.id,
    minSeverity: c.minSeverity,
    maxSeverity: c.maxSeverity,
    populationSuitability: c.populationSuitability ?? [],
    targetSpecialty: c.targetSpecialty ?? [],
    format: c.format,
    sessionCount: c.sessionCount,
    sessions: (c.sessions ?? []).map((s) => ({
      number: s.number,
      title: s.title,
      durationMin: s.durationMin ?? undefined,
      objectives: s.objectives ?? [],
    })),
  });

  /**
   * Invalidate toan bo cache lien quan den curricula (sau khi write xong).
   * Parallel de khong block response neu Redis slow. Pattern:
   * - `curriculum:<id>:*` → detail.
   * - `curricula:list:*` → GET / (theo userId, nen xoa het de moi user thay fresh).
   * - `curricula:recommended:*` → ranking (thay doi sau CRUD).
   * - `curricula:templates` → templates list (clone moi sinh curriculum moi).
   * Loi Redis khong can throw — write da commit DB, cache stale se tu expire.
   */
  const invalidateAllCurricula = (curriculumId?: string): Promise<unknown> => {
    const patterns = [
      'curricula:list:*',
      'curricula:recommended:*',
      'curricula:templates',
    ];
    if (curriculumId) {
      patterns.push(`curriculum:${curriculumId}`);
    }
    return Promise.all(patterns.map((p) => cacheInvalidate(p)));
  };

  /** GET /api/v1/curricula — danh sach curriculum kem sessions. */
  router.get(
    '/',
    requireAuth,
    ALL_ROLES,
    validate({ query: listSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listSchema> }).validatedQuery;
      // Cache key gom userId (mine filter) + query (counselorId, limit).
      // TTL 10 phut: list curricula thay doi cham, nhung author co the vua
      // tao curriculum moi nen write-handler phai invalidate pattern.
      const cacheKey = `curricula:list:${req.user!.id}:${queryHash(q)}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const curricula = await curriculumRepo.find({
            where: {
              ...(q.mine ? { authorCounselorId: req.user!.id } : {}),
              ...(q.counselorId ? { authorCounselorId: q.counselorId } : {}),
            },
            relations: { sessions: true },
            order: { createdAt: 'ASC' },
            take: q.limit,
          } as never);
          return { curricula };
        },
        600, // 10 phut
      );
      res.json(data);
    }),
  );

  /** GET /api/v1/curricula/templates — curriculum mau de clone. */
  router.get(
    '/templates',
    asyncHandler(async (_req, res) => {
      // Curriculum templates gan nhu static (chi admin sua qua content-admin).
      // TTL 30 phut la du; neu admin sua, content-admin route se invalidate.
      const { data } = await cachedRead(
        'curricula:templates',
        async () => {
          const templates = await templateRepo.find();
          return { templates };
        },
        1800, // 30 phut
      );
      res.json(data);
    }),
  );

  /**
   * GET /api/v1/curricula/recommended — xep hang curriculum theo client.
   * `hasCrisis=true` se bi danh dau khong phu hop (Provider Guide: can
   * on dinh truoc, Brief CBT khong phai la can thihep khu hoang).
   */
  router.get(
    '/recommended',
    requireAuth,
    ALL_ROLES,
    validate({ query: recommendSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof recommendSchema> })
        .validatedQuery;
      // Ranking phu thuoc PHQ-9 score (thay doi theo thoi gian) → TTL thap (2p).
      const cacheKey = `curricula:recommended:${queryHash(q)}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const curricula = await curriculumRepo.find({ relations: { sessions: true } });
          const recommendations = recommendCurricula(
            curricula.map((c) => toShape(c)),
            {
              phq9Score: q.phq9Score,
              populations: q.populations,
              specialtyNeeded: q.specialtyNeeded,
              preferredFormat: q.preferredFormat,
              hasCrisis: q.hasCrisis,
            },
            q.limit,
          );

          return {
            recommendations: recommendations.map((r) => ({
              curriculum: curricula.find((c) => c.id === r.curriculum.id) ?? r.curriculum,
              score: r.score,
              validation: r.validation,
            })),
            sessionCount: q.phq9Score != null ? recommendSessionCount(q.phq9Score) : null,
          };
        },
        120, // 2 phut
      );
      res.json(data);
    }),
  );

  /** GET /api/v1/curricula/:id — chi tiet curriculum. */
  router.get(
    '/:id',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      // Detail curriculum: TTL 10 phut. Invalidate khi PATCH/DELETE.
      const cacheKey = `curriculum:${id}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const curriculum = await curriculumRepo.findOne({
            where: { id },
            relations: { sessions: true },
          });
          if (!curriculum) throw AppError.notFound('curriculum');

          const enrollments = await enrollmentRepo.find({
            where: { curriculumId: id },
            relations: { client: true },
          });

          return {
            curriculum,
            enrollments: enrollments.map((e) => ({
              id: e.id,
              clientId: e.clientId,
              clientName: e.client?.fullName ?? null,
              status: e.status,
              progress: e.progress,
              startedAt: e.startedAt,
            })),
          };
        },
        600, // 10 phut
      );
      res.json(data);
    }),
  );

  /** GET /api/v1/curricula/:id/next — buoi tiep theo cho 1 client da enroll. */
  router.get(
    '/:id/next',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const curriculumId = req.params.id as string;
      const clientId =
        typeof req.query.clientId === 'string' ? req.query.clientId : req.user!.id;

      const curriculum = await curriculumRepo.findOne({
        where: { id: curriculumId },
        relations: { sessions: true },
      });
      if (!curriculum) throw AppError.notFound('curriculum');

      const submissions = await submissionRepo.find({
        where: { clientId },
        order: { createdAt: 'ASC' },
      } as never);

      // Mot bai nop = mot buoi da xong. Dung curriculum session cua ban ghi
      // gan nhat de suy ra so buoi.
      const completed = submissions.map((s, index) => ({
        sessionNumber: index + 1,
        status: s.status === 'draft' ? 'draft' : 'submitted',
      }));

      const next = nextSessionAfter(toShape(curriculum), completed);

      res.json({
        ...next,
        progress: calculateCurriculumProgress(toShape(curriculum), completed),
        objectives: curriculum.sessions.find((s) => s.number === next.nextSession)?.objectives ?? [],
      });
    }),
  );

  /** POST /api/v1/curricula — counselor tao curriculum rieng. */
  router.post(
    '/',
    requireAuth,
    COUNSELOR_UP,
    validate({ body: createSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createSchema>;
      const id = `cur-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const curriculum = await curriculumRepo.save(
        curriculumRepo.create({
          id,
          title: body.title,
          shortTitle: body.shortTitle ?? null,
          summary: body.summary ?? null,
          targetSpecialty: body.targetSpecialty,
          minSeverity: body.minSeverity,
          maxSeverity: body.maxSeverity,
          populationSuitability: body.populationSuitability,
          sessionCount: body.sessions.length,
          sessionDurationMin: body.sessionDurationMin,
          format: body.format,
          techniques: body.techniques,
          source: body.source ?? null,
          templateId: null,
          authorCounselorId: req.user?.id ?? null,
        }),
      );

      const sessions = await sessionRepo.save(
        body.sessions.map((s) =>
          sessionRepo.create({
            id: `cs-${id}-${s.number}`,
            curriculumId: id,
            number: s.number,
            title: s.title,
            durationMin: s.durationMin ?? curriculum.sessionDurationMin,
            objectives: s.objectives,
            agenda: s.agenda,
          }),
        ),
      );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'treatment_curriculum',
        entityId: id,
        metadata: { sessionCount: sessions.length },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      // Write-through: invalidate list + recommended + templates (clone moi).
      void invalidateAllCurricula(id);

      res.status(201).json({ ...curriculum, sessions });
    }),
  );

  /** POST /api/v1/curricula/templates/:templateId/clone — sao chep template. */
  router.post(
    '/templates/:templateId/clone',
    requireAuth,
    COUNSELOR_UP,
    asyncHandler(async (req, res) => {
      const templateId = req.params.templateId as string;
      const template = await templateRepo.findOneBy({ id: templateId });
      if (!template) throw AppError.notFound('curriculum template');

      const id = `cur-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const rawSessions = (template.sessions ?? []) as Array<{
        number?: number;
        title?: string;
        durationMin?: number | null;
        objectives?: string[];
        agenda?: string[];
      }>;

      const curriculum = await curriculumRepo.save(
        curriculumRepo.create({
          id,
          title: template.name,
          shortTitle: template.shortTitle ?? null,
          summary: template.description ?? null,
          targetSpecialty: template.targetSpecialty ?? [],
          minSeverity: template.minSeverity,
          maxSeverity: template.maxSeverity,
          populationSuitability: template.populationSuitability ?? [],
          sessionCount: template.sessionCount,
          sessionDurationMin: template.sessionDurationMin,
          format: 'video',
          techniques: template.techniques ?? [],
          source: template.source,
          templateId,
          authorCounselorId: req.user?.id ?? null,
        }),
      );

      if (rawSessions.length > 0) {
        await sessionRepo.save(
          rawSessions.map((s, index) =>
            sessionRepo.create({
              id: `cs-${id}-${s.number ?? index + 1}`,
              curriculumId: id,
              number: s.number ?? index + 1,
              title: s.title ?? `Buoi ${(s.number ?? index + 1)}`,
              durationMin: s.durationMin ?? template.sessionDurationMin,
              objectives: s.objectives ?? [],
              agenda: s.agenda ?? [],
            }),
          ),
        );
      }

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'clone',
        entity: 'curriculum_template',
        entityId: id,
        metadata: { templateId },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      // Write-through: clone sinh curriculum moi → invalidate het list/rec/templates.
      void invalidateAllCurricula(id);

      res.status(201).json(curriculum);
    }),
  );

  /**
   * PATCH /api/v1/curricula/:id — sua curriculum cua chinh tham van vien.
   *
   * Chi tac gia duoc sua. Curriculum clone tu thu vien mau cung do tac gia soan
   * nen van sua duoc; curriculum seed (khong co `authorCounselorId`) thi read-only.
   * `sessions` thay the toan bo danh sach khi gui, con khong gui thi giu nguyen.
   */
  router.patch(
    '/:id',
    requireAuth,
    COUNSELOR_UP,
    validate({ body: updateSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof updateSchema>;

      const existing = await curriculumRepo.findOne({
        where: { id },
        relations: { sessions: true },
      });
      if (!existing) throw AppError.notFound('curriculum');
      // Admin được sửa mọi curriculum (kể cả curriculum seed do không có author),
      // counselor chỉ được sửa curriculum do chính mình tạo.
      if (req.user!.role !== 'admin' && existing.authorCounselorId !== req.user!.id) {
        throw AppError.forbidden('Chi tac gia curriculum moi sua duoc ban nay');
      }

      const { sessions, ...scalars } = body;
      const patch: Record<string, unknown> = { ...scalars };
      if (sessions) {
        patch.sessionCount = sessions.length;
      }
      if (Object.keys(patch).length > 0) {
        await curriculumRepo.update({ id }, patch);
      }

      if (sessions) {
        // Xoa het session cu (ke ca dang soft-delete truoc do) roi ghi lai —
        // `number` la khoa nghiep vu nen thay the ca duoi don gian hon diff.
        await sessionRepo.delete({ curriculumId: id });
        await sessionRepo.save(
          sessions.map((s) =>
            sessionRepo.create({
              id: `cs-${id}-${s.number}`,
              curriculumId: id,
              number: s.number,
              title: s.title,
              durationMin: s.durationMin ?? existing.sessionDurationMin,
              objectives: s.objectives,
              agenda: s.agenda,
            }),
          ),
        );
      }

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'update',
        entity: 'treatment_curriculum',
        entityId: id,
        metadata: { fields: Object.keys(body) },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await curriculumRepo.findOne({
        where: { id },
        relations: { sessions: true },
      });

      // Write-through: PATCH doi noi dung → invalidate detail + list + recommended.
      void invalidateAllCurricula(id);

      res.json(updated);
    }),
  );

  /**
   * DELETE /api/v1/curricula/:id — xoa curriculum cua chinh tham van vien.
   *
   * Xoa mem (`softDelete`) nhung van tra ve 204: du lieu da gan cho benh nhan
   * nen khong xoa hanh.
   */
  router.delete(
    '/:id',
    requireAuth,
    COUNSELOR_UP,
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const existing = await curriculumRepo.findOneBy({ id });
      if (!existing) throw AppError.notFound('curriculum');
      // Admin được xoá mọi curriculum (kể cả curriculum seed), counselor chỉ
      // được xoá curriculum do chính mình tạo.
      if (req.user!.role !== 'admin' && existing.authorCounselorId !== req.user!.id) {
        throw AppError.forbidden('Chi tac gia curriculum moi xoa duoc ban nay');
      }

      await curriculumRepo.softDelete({ id });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'delete',
        entity: 'treatment_curriculum',
        entityId: id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      // Write-through: soft delete → invalidate het (list khong con curriculum nay).
      void invalidateAllCurricula(id);

      res.status(204).send();
    }),
  );

  /** POST /api/v1/curricula/enroll — keo lai benh nhan vao curriculum. */
  router.post(
    '/enroll',    requireAuth,
    COUNSELOR_UP,
    validate({ body: enrollSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof enrollSchema>;
      if (!(await userRepo.exists({ where: { id: body.clientId } }))) {
        throw AppError.notFound('client');
      }
      if (!(await curriculumRepo.exists({ where: { id: body.curriculumId } }))) {
        throw AppError.notFound('curriculum');
      }

      // Tránh duplicate enrollments: counselor bấm "Giao" 2 lần liên tiếp
      // không được tạo 2 row enrollment trùng `clientId+curriculumId`. Nếu
      // đã có row active/completed/paused/dropped → trả về 200 + row cũ
      // (idempotent). Nếu không có → tạo mới ở trạng thái 'active'.
      const existing = await enrollmentRepo.findOne({
        where: { clientId: body.clientId, curriculumId: body.curriculumId },
        order: { createdAt: 'DESC' },
      });
      if (existing) {
        // Idempotent: trả về row hiện tại, status 200 (không phải 201).
        return res.status(200).json(existing);
      }

      const id = `en-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const enrollment = await enrollmentRepo.save(
        enrollmentRepo.create({
          id,
          clientId: body.clientId,
          curriculumId: body.curriculumId,
          counselorId: body.counselorId ?? req.user?.id ?? null,
          status: 'active',
          progress: 0,
          startedAt: new Date(),
        }),
      );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'enrollment',
        entityId: id,
        metadata: { clientId: body.clientId, curriculumId: enrollment.curriculumId },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json(enrollment);
    }),
  );

  /** GET /api/v1/curricula/enrollments/client/:clientId. */
  router.get(
    '/enrollments/client/:clientId',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const rows = await enrollmentRepo.find({
        where: { clientId: req.params.clientId as string },
        order: { createdAt: 'DESC' },
      });
      res.json({ enrollments: rows });
    }),
  );

  return router;
}
