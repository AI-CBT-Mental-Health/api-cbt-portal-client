/**
 * Treatment module — curricula, sessions, enrollments.
 *
 * Curriculum khong chua bai tap soan san: Provider Guide quy dinh bai tap
 * phu thuoc benh nhan va do bac si quyet dinh o tung buoi. `nextSessionAfter()`
 * chi xac dinh buoi ke tiep, KHONG gan bai tap.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`. Route giờ chỉ validate → gọi
 * `TreatmentService` → trả DTO. Xem `TreatmentService.ts` cho bảng ánh xạ đầy
 * đủ hành vi TypeORM → Drizzle.
 *
 * Lớp cache (`cachedRead` / `cacheInvalidate`) **giữ nguyên** — service chỉ lo
 * phần truy cận DB, cache key và TTL không đổi.
 */
import { Router } from 'express';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { enrollments } from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';
import { z } from 'zod';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { type Db } from '../../../database/db.js';
import { TreatmentService, type CurriculumWithSessions } from '../application/TreatmentService.js';
import { CurriculumFeedbackService } from '../application/CurriculumFeedbackService.js';
import { SessionStudyService } from '../application/SessionStudyService.js';
import {
  MAX_LESSON_PLAN_LENGTH,
  MAX_MATERIALS_PER_SESSION,
  materialSchema,
  redactSessionContent,
} from '../domain/sessionContent.js';
import { REVIEW_GRADES } from '../domain/sessionReview.js';
import { getCbtReferenceCatalog } from '../domain/cbtReference.js';
import { cancelEnrollment } from '../application/cancelEnrollment.js';
import { NotificationService } from '../../notifications/domain/notificationService.js';
import { logger } from '../../../core/logger/logger.js';
import { cachedRead, cacheInvalidate, queryHash } from '../../../core/cache/index.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');

const listSchema = z.object({
  counselorId: z.string().max(64).optional(),
  /** `mine=true` — chỉ curriculum do tham vấn viên đang đăng nhập soạn. */
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  /**
   * Phase E — lọc theo kho:
   *  - `global` — kho chung do admin soạn (bác sĩ chỉ xem + sao chép).
   *  - `personal` — kho riêng của bác sĩ (sửa/xoá được).
   *
   * Không truyền → trả tất cả (admin dùng).
   */
  scope: z.enum(['global', 'personal']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  search: z.string().max(200).optional(),
  severity: z.string().max(32).optional(),
  length: z.enum(['all', 'short', 'long']).optional(),
});

/**
 * `schedule.json` / `quiz-assignments.json` của FE từng dùng slug ngắn làm
 * `courseId` (`depression-cbt`) trong khi `curricula.json` dùng id đầy đủ
 * (`curriculum-depression-001`). Seed giữ nguyên giá trị trong cột nên hai hệ
 * id vẫn còn lẫn lộn trong DB. Module `therapy-sessions` đã có helper
 * `resolveCourseId` để dịch 1 chiều, nên module này không cần nữa.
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

const sessionSchema = z.object({
  number: z.number().int().min(1),
  title: z.string().min(1).max(500),
  durationMin: z.number().int().min(5).max(240).nullable().optional(),
  objectives: z.array(z.string().max(1000)).default([]),
  agenda: z.array(z.string().max(1000)).default([]),
  lessonPlan: z.string().max(MAX_LESSON_PLAN_LENGTH).nullable().optional(),
  materials: z.array(materialSchema).max(MAX_MATERIALS_PER_SESSION).default([]),
});

const createSchema = z.object({
  title: z.string().min(1).max(500),
  shortTitle: z.string().max(255).nullable().optional(),
  subtitle: z.string().max(500).nullable().optional(),
  summary: z.string().max(4000).nullable().optional(),
  level: z.string().max(100).nullable().optional(),
  durationLabel: z.string().max(100).nullable().optional(),
  outcomes: z.array(z.string().max(500)).max(20).default([]),
  scheduleNote: z.string().max(1000).nullable().optional(),
  recommendations: z.string().max(10000).nullable().optional(),
  facilitatorName: z.string().max(200).nullable().optional(),
  facilitatorBio: z.string().max(2000).nullable().optional(),
  targetSpecialty: z.array(z.string().max(200)).default([]),
  minSeverity: z.string().max(32).default('mild'),
  maxSeverity: z.string().max(32).default('severe'),
  populationSuitability: z.array(z.string().max(200)).default([]),
  sessionDurationMin: z.number().int().min(5).max(240).default(50),
  format: z.string().max(32).default('video'),
  techniques: z.array(z.string().max(200)).default([]),
  source: z.string().max(500).nullable().optional(),
  sessions: z.array(sessionSchema).min(1),
});

const updateSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  shortTitle: z.string().max(255).nullable().optional(),
  subtitle: z.string().max(500).nullable().optional(),
  summary: z.string().max(4000).nullable().optional(),
  level: z.string().max(100).nullable().optional(),
  durationLabel: z.string().max(100).nullable().optional(),
  outcomes: z.array(z.string().max(500)).max(20).optional(),
  scheduleNote: z.string().max(1000).nullable().optional(),
  recommendations: z.string().max(10000).nullable().optional(),
  facilitatorName: z.string().max(200).nullable().optional(),
  facilitatorBio: z.string().max(2000).nullable().optional(),
  targetSpecialty: z.array(z.string().max(200)).optional(),
  minSeverity: z.string().max(32).optional(),
  maxSeverity: z.string().max(32).optional(),
  populationSuitability: z.array(z.string().max(200)).optional(),
  sessionDurationMin: z.number().int().min(5).max(240).optional(),
  format: z.string().max(32).optional(),
  techniques: z.array(z.string().max(200)).optional(),
  source: z.string().max(500).nullable().optional(),
  sessions: z.array(sessionSchema).optional(),
});

const sessionParamsSchema = z.object({
  id: z.string().min(1).max(64),
  number: z.coerce.number().int().min(1).max(200),
});

const reviewBodySchema = z.object({
  grade: z.enum(REVIEW_GRADES),
});

const enrollSchema = z.object({
  curriculumId: z.string().min(1).max(64),
  clientId: z.string().min(1).max(64),
  counselorId: z.string().max(64).nullable().optional(),
});

/** Client không được đọc giáo án/tài liệu qua list/detail — chỉ qua endpoint `/study`. */
function forViewer(role: string): <T extends CurriculumWithSessions>(c: T) => T {
  return role === 'client' ? redactSessionContent : (c) => c;
}

export function createTreatmentRouter(db: Db): Router {
  const router = Router();
  const service = new TreatmentService(db);
  const study = new SessionStudyService(db);
  const audit = new DrizzleAuditService(db);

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
    const patterns = ['curricula:list:*', 'curricula:recommended:*', 'curricula:templates'];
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
      const cacheKey = `curricula:list:v2:${req.user!.id}:${queryHash(q)}`;
      const { data } = await cachedRead(
        cacheKey,
        async () => {
          const result = await service.listCurricula({
            mine: q.mine,
            counselorId: q.counselorId,
            actorId: req.user!.id,
            page: q.page,
            search: q.search,
            severity: q.severity,
            length: q.length,
            limit: q.limit,
            scope: q.scope,
          });
          return result;
        },
        600, // 10 phut
      );
      res.json({
        curricula: data.curricula.map(forViewer(req.user!.role)),
        total: data.total,
        page: q.page,
        limit: q.limit,
        hasMore: q.page * q.limit < data.total,
      });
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
          const templates = await service.listTemplates();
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
          const result = await service.recommend({
            phq9Score: q.phq9Score,
            populations: q.populations,
            specialtyNeeded: q.specialtyNeeded,
            preferredFormat: q.preferredFormat,
            hasCrisis: q.hasCrisis,
            limit: q.limit,
          });
          return result;
        },
        120, // 2 phut
      );
      const redact = forViewer(req.user!.role);
      res.json({
        ...data,
        recommendations: data.recommendations.map((r) => ({
          ...r,
          curriculum: redact(r.curriculum as CurriculumWithSessions),
        })),
      });
    }),
  );

  /**
   * GET /api/v1/curricula/cbt-reference — catalog nguồn CBT (module, worksheet,
   * 2 outline mẫu Appendix B).
   *
   * ## Vì sao phải đặt TRƯỚC `/:id`
   *
   * Express khớp route theo thứ tự đăng ký. Nếu `/cbt-reference` nằm sau
   * `/:id` thì router sẽ bắt "cbt-reference" như một `id` và trả 404. Vì vậy
   * route này phải khai báo trước `router.get('/:id', ...)`.
   *
   * ## Auth
   *
   * Yêu cầu đăng nhập (mọi vai trò) vì đây là tài liệu chuyên môn dành cho
   * người soạn chương trình — không phải nội dung bệnh nhân.
   *
   * Catalog là dữ liệu tĩnh trong code nên cache dài (1 giờ); TTL ngắn chỉ
   * tốn Redis mà không đổi nội dung.
   */
  router.get(
    '/cbt-reference',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (_req, res) => {
      const { data } = await cachedRead('curricula:cbt-reference', async () => {
        return getCbtReferenceCatalog();
      }, 3600); // 1 giờ
      res.json(data);
    }),
  );

  router.get(
    '/:id/feedback',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      await service.getCurriculum(req.params.id as string);
      res.json(
        await new CurriculumFeedbackService(db).list(
          req.params.id as string,
          req.user!.role === 'client' ? req.user!.id : undefined,
        ),
      );
    }),
  );
  router.put(
    '/:id/feedback',
    requireAuth,
    roleGuard('client'),
    validate({
      body: z.object({
        rating: z.number().int().min(1).max(5),
        comment: z.string().trim().min(1).max(2000),
      }),
    }),
    asyncHandler(async (req, res) => {
      await new CurriculumFeedbackService(db).submit(
        req.params.id as string,
        req.user!.id,
        (req.body as { rating: number; comment: string }).rating,
        (req.body as { rating: number; comment: string }).comment,
      );
      res.status(204).end();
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
          return await service.getCurriculum(id);
        },
        600, // 10 phut
      );
      // Cache dùng chung mọi user → ẩn giáo án/tài liệu theo role SAU khi đọc cache.
      res.json({ ...data, curriculum: forViewer(req.user!.role)(data.curriculum) });
    }),
  );

  /**
   * GET /api/v1/curricula/:id/sessions/:number/study — giáo án + tài liệu 1 buổi.
   *
   * Client phải có enrollment của curriculum này; counselor/admin đọc tự do
   * (để xem trước khi soạn).
   */
  router.get(
    '/:id/sessions/:number/study',
    requireAuth,
    ALL_ROLES,
    validate({ params: sessionParamsSchema }),
    asyncHandler(async (req, res) => {
      const { id, number } = req.params as unknown as z.infer<typeof sessionParamsSchema>;
      if (req.user!.role === 'client') await study.assertClientEnrolled(req.user!.id, id, true);
      res.json(await study.getStudyContent(id, number));
    }),
  );

  /** GET /api/v1/curricula/:id/reviews — lịch ôn tập (FSRS) của client đang đăng nhập. */
  router.get(
    '/:id/reviews',
    requireAuth,
    roleGuard('client'),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      await study.assertClientEnrolled(req.user!.id, id, true);
      res.json({ reviews: await study.listReviews(req.user!.id, id) });
    }),
  );

  /** POST /api/v1/curricula/:id/sessions/:number/review — client tự đánh giá mức nhớ. */
  router.post(
    '/:id/sessions/:number/review',
    requireAuth,
    roleGuard('client'),
    validate({ params: sessionParamsSchema, body: reviewBodySchema }),
    asyncHandler(async (req, res) => {
      const { id, number } = req.params as unknown as z.infer<typeof sessionParamsSchema>;
      const { grade } = req.body as z.infer<typeof reviewBodySchema>;
      await study.assertClientEnrolled(req.user!.id, id);
      const review = await study.submitReview({
        clientId: req.user!.id,
        curriculumId: id,
        sessionNumber: number,
        grade,
      });
      res.status(201).json(review);
    }),
  );

  /** GET /api/v1/curricula/:id/next — buoi tiep theo cho 1 client da enroll. */
  router.get(
    '/:id/next',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      const curriculumId = req.params.id as string;
      const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : req.user!.id;

      const result = await service.nextSession(curriculumId, clientId);
      res.json(result);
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

      const curriculum = await service.createCurriculum({
        title: body.title,
        shortTitle: body.shortTitle ?? null,
        subtitle: body.subtitle ?? null,
        summary: body.summary ?? null,
        level: body.level ?? null,
        durationLabel: body.durationLabel ?? null,
        outcomes: body.outcomes,
        scheduleNote: body.scheduleNote ?? null,
        recommendations: body.recommendations ?? null,
        testimonials: null,
        facilitatorName: body.facilitatorName ?? null,
        facilitatorBio: body.facilitatorBio ?? null,
        targetSpecialty: body.targetSpecialty,
        minSeverity: body.minSeverity,
        maxSeverity: body.maxSeverity,
        populationSuitability: body.populationSuitability,
        sessionDurationMin: body.sessionDurationMin,
        format: body.format,
        techniques: body.techniques,
        source: body.source ?? null,
        sessions: body.sessions.map((s) => ({
          number: s.number,
          title: s.title,
          durationMin: s.durationMin ?? null,
          objectives: s.objectives,
          agenda: s.agenda,
          lessonPlan: s.lessonPlan ?? null,
          materials: s.materials,
        })),
        authorCounselorId: req.user?.id ?? null,
        // Phase E — admin soạn kho chung (bác sĩ clone về kho riêng), bác sĩ
        // tự soạn thì vào kho riêng của họ.
        scope: req.user?.role === 'admin' ? 'global' : 'personal',
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'treatment_curriculum',
        entityId: curriculum.id,
        metadata: { sessionCount: curriculum.sessions.length },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      // Write-through: invalidate list + recommended + templates (clone moi).
      void invalidateAllCurricula(curriculum.id);

      res.status(201).json(curriculum);
    }),
  );

  /** POST /api/v1/curricula/templates/:templateId/clone — sao chep template. */
  router.post(
    '/templates/:templateId/clone',
    requireAuth,
    COUNSELOR_UP,
    asyncHandler(async (req, res) => {
      const templateId = req.params.templateId as string;

      // Phase E — admin nhân bản trong kho chung (`scope='global'`), bác sĩ
      // clone về kho riêng (`scope='personal'`).
      const { curriculum } = await service.cloneTemplate(
        templateId,
        req.user?.id ?? null,
        req.user?.role === 'admin' ? 'global' : 'personal',
      );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'clone',
        entity: 'curriculum_template',
        entityId: curriculum.id,
        metadata: { templateId },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      // Write-through: clone sinh curriculum moi → invalidate het list/rec/templates.
      void invalidateAllCurricula(curriculum.id);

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
      const body = req.body as Record<string, unknown>;

      const { curriculum: previous } = await service.getCurriculum(id);
      const updated = await service.updateCurriculum(id, body, {
        id: req.user!.id,
        role: req.user!.role,
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'update',
        entity: 'treatment_curriculum',
        entityId: id,
        // Chỉ liệt kê field **thật sự** được gửi — body có key `undefined` vẫn
        // bị đếm là "đã đổi" nếu dùng `Object.keys(body)`.
        metadata: {
          changes: Object.fromEntries(
            Object.entries(body)
              .filter(
                ([field, value]) =>
                  value !== undefined &&
                  JSON.stringify(previous[field as keyof typeof previous]) !==
                    JSON.stringify(value),
              )
              .map(([field, value]) => [
                field,
                { old: previous[field as keyof typeof previous] ?? null, new: value },
              ]),
          ),
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      try {
        const recipients = await db
          .select({ clientId: enrollments.clientId })
          .from(enrollments)
          .where(
            and(
              eq(enrollments.curriculumId, id),
              inArray(enrollments.status, ['active', 'paused']),
              isNull(enrollments.deletedAt),
            ),
          );
        const notifications = new NotificationService(db);
        for (const clientId of new Set(recipients.map((row) => row.clientId))) {
          await notifications.dispatch('curriculum_updated', {
            userId: clientId,
            actorId: req.user!.id,
            actionUrl: `/client/sessions/courses/${encodeURIComponent(id)}`,
            data: { curriculumId: id },
          });
        }
      } catch (err) {
        logger.error({ err, curriculumId: id }, 'Curriculum update notifications failed');
      }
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

      await service.softDeleteCurriculum(id, { id: req.user!.id, role: req.user!.role });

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
    '/enroll',
    requireAuth,
    COUNSELOR_UP,
    validate({ body: enrollSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof enrollSchema>;

      const { enrollment, created } = await service.enroll({
        curriculumId: body.curriculumId,
        clientId: body.clientId,
        counselorId:
          req.user!.role === 'therapist' ? req.user!.id : (body.counselorId ?? req.user!.id),
      });

      if (!created) {
        // Idempotent: trả về row hiện tại, status 200 (không phải 201).
        return res.status(200).json(enrollment);
      }

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'enrollment',
        entityId: enrollment.id,
        metadata: { clientId: body.clientId, curriculumId: enrollment.curriculumId },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      try {
        await new NotificationService(db).dispatch('curriculum_invited', {
          userId: body.clientId,
          actorId: req.user!.id,
          actionUrl: `/client/sessions?invitation=${encodeURIComponent(enrollment.id)}`,
          data: { enrollmentId: enrollment.id, curriculumId: enrollment.curriculumId },
        });
      } catch (error) {
        logger.error(
          { err: error, enrollmentId: enrollment.id },
          'Failed to notify curriculum invitation',
        );
      }
      res.status(201).json(enrollment);
    }),
  );

  router.post(
    '/enrollments/:id/accept',
    requireAuth,
    roleGuard('client'),
    asyncHandler(async (req, res) => {
      const enrollment = await service.acceptEnrollment(req.params.id as string, req.user!.id);
      await audit.record({
        actorId: req.user!.id,
        action: 'update',
        entity: 'enrollment',
        entityId: enrollment.id,
        metadata: { action: 'client_accept' },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      res.json(enrollment);
    }),
  );

  router.post(
    '/enrollments/:id/cancel',
    requireAuth,
    roleGuard('client'),
    validate({ body: z.object({ reason: z.string().trim().min(1).max(2000) }) }),
    asyncHandler(async (req, res) => {
      const result = await cancelEnrollment(
        db,
        req.params.id as string,
        req.user!.id,
        (req.body as { reason: string }).reason,
      );
      if (result.changed) {
        await audit.record({
          actorId: req.user!.id,
          action: 'update',
          entity: 'enrollment',
          entityId: result.enrollment.id,
          metadata: { action: 'client_cancel', cancelledSessionIds: result.cancelledSessionIds },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        if (result.enrollment.counselorId) {
          try {
            await new NotificationService(db).dispatch('enrollment_cancelled', {
              userId: result.enrollment.counselorId,
              actorId: req.user!.id,
              actionUrl: `/therapist/clients/${encodeURIComponent(req.user!.id)}/courses/${encodeURIComponent(result.enrollment.curriculumId)}`,
              data: {
                enrollmentId: result.enrollment.id,
                cancelledCount: result.cancelledSessionIds.length,
              },
            });
          } catch {
            logger.warn(
              { enrollmentId: result.enrollment.id },
              'Cancellation committed; realtime notification failed',
            );
          }
        }
      }
      res.json(result);
    }),
  );

  /** GET /api/v1/curricula/enrollments/client/:clientId. */
  router.get(
    '/enrollments/client/:clientId',
    requireAuth,
    ALL_ROLES,
    asyncHandler(async (req, res) => {
      if (req.user!.role === 'client' && req.params.clientId !== req.user!.id)
        throw AppError.forbidden();
      const enrollments = await service.listEnrollmentsByClient(req.params.clientId as string);
      res.json({
        enrollments:
          req.user!.role === 'therapist'
            ? enrollments.filter((e) => e.counselorId === req.user!.id)
            : enrollments,
      });
    }),
  );

  return router;
}
