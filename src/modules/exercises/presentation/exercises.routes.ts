/**
 * Exercises — bài tập (homework) gán cho bệnh nhân.
 *
 * Client chỉ thấy/nộp bài của chính mình; counselor thấy bài đã gán cho bệnh
 * nhân mình phụ trách. `answer` là dữ liệu lâm sàng nên không ghi vào log.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Trước đây route chứa luôn query logic (`repo.find`, `repo.save`…) — giờ
 * chỉ còn validate → gọi `ExerciseService` → trả DTO, đúng convention của
 * `HandoutCatalogService` (Pha 2). Xem `ExerciseService.ts` cho bảng ánh xạ
 * đầy đủ các hành vi TypeORM → Drizzle.
 *
 * ## Hợp đồng response không đổi
 *
 * Bản TypeORM trả entity `Exercise` thô. Bản Drizzle trả `ExerciseRecord`:
 * - `answer` → **object** (đã parse), không phải JSON string.
 * - `submittedAt`/`createdAt`/`updatedAt` → **chuỗi ISO** thay vì `Date`
 *   (`res.json()` vốn đã serialize `Date` ra ISO nên client không đổi).
 * - `gradedById` giữ nguyên tên dù cột DB là `graded_by`.
 * - Thêm `sessionNumber` như bản cũ (route tự gắn, giờ service lo).
 */
import {
  materialSchema,
  MAX_MATERIALS_PER_SESSION,
} from '../../treatment/domain/sessionContent.js';
import { NotificationService } from '../../notifications/domain/notificationService.js';
import { logger } from '../../../core/logger/logger.js';
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { exerciseRubrics, exerciseVersions } from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';
import { z } from 'zod';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { type Db } from '../../../database/db.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { ExerciseService } from '../application/ExerciseService.js';
import { submissionFilesRouter } from './submissionFiles.routes.js';
import { submissionReviewRouter } from './submissionReview.routes.js';
import { exerciseAccess } from '../application/submissionAccess.js';
import { rubricSchema } from '../domain/submissionPolicy.js';
import { worksheetSnapshotSchema } from '../domain/worksheetAssignment.js';

const ALL_ROLES = roleGuard('client', 'therapist', 'supervisor', 'admin');
const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');

const statusEnum = z.enum([
  'assigned',
  'in_progress',
  'submitted',
  'graded',
  'revision_requested',
]);

const listSchema = z.object({
  search: z.string().max(200).optional(),
  sessionNumber: z.coerce.number().int().min(1).max(1000).optional(),
  ids: z
    .string()
    .max(14000)
    .transform((value) => value.split(',').filter(Boolean))
    .pipe(z.array(z.string().max(64)).max(200))
    .optional(),
  clientId: z.string().max(64).optional(),
  // Một hoặc nhiều status, phân tách bằng dấu phẩy: `?status=submitted,graded`.
  status: z
    .string()
    .max(100)
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(statusEnum).min(1).max(4))
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
});

const createSchema = z.object({
  clientId: z.string().min(1).max(64),
    title: z.string().min(1).max(500),
  rubric: rubricSchema.optional(),
  materials: z.array(materialSchema).max(MAX_MATERIALS_PER_SESSION).default([]),
  description: z.string().max(2000).nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
  allowLateSubmission: z.boolean().optional(),
  sessionId: z.string().max(64).nullable().optional(),
  /**
   * Ảnh chụp worksheet lúc giao (provenance).
   *
   * Không có → bài tập nộp tệp thuần (như cũ). Có → bệnh nhân điền form có
   * cấu trúc theo đúng schema này.
   */
  worksheetSnapshot: worksheetSnapshotSchema.nullable().optional(),
});

const submitSchema = z.object({
  answer: z.record(z.string(), z.unknown()),
});

const gradeSchema = z.object({
  score: z.number().int().min(0).max(100),
  feedback: z.string().max(2000).nullable().optional(),
});

/**
 * Lý do yêu cầu nộp lại — **bắt buộc**.
 *
 * Yêu cầu nộp lại mà không nói lý do thì thân chủ không biết sửa gì; đây là
 * thông tin lâm sàng, không phải ghi chú tuỳ chọn.
 */
const revisionSchema = z.object({
  feedback: z.string().trim().min(1).max(2000),
});

/**
 * Body sửa bài tập — chỉ các field được phép chỉnh sửa.
 *
 * `.strict()` chặn mass-assignment: client không thể gửi `status`,
 * `answer`, `gradeScore`, `clientId`… để tự chấm điểm hoặc chuyển bài sang
 * người khác.
 *
 * Sửa được **chi tiết** đề bài: `title` / `description` / `dueDate` /
 * `allowLateSubmission` / `materials` / `rubric` / `worksheetSnapshot`.
 * Hai field cuối bị khoá khi bài **đã có bài nộp** — xem `ExerciseService.update`
 * (worksheet) và route PATCH (rubric), vì cả hai là thoả thuận với bài nộp cũ.
 */
const updateSchema = z
  .object({
    title: z.string().min(1).max(500).optional(),
    description: z.string().max(2000).nullable().optional(),
    dueDate: z.iso.date().nullable().optional(),
    allowLateSubmission: z.boolean().optional(),
    materials: z.array(materialSchema).max(MAX_MATERIALS_PER_SESSION).optional(),
    rubric: rubricSchema.optional(),
    worksheetSnapshot: worksheetSnapshotSchema.nullable().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    error: 'Cần ít nhất một trường để cập nhật.',
  });

export function createExercisesRouter(db: Db): Router {
  const router = Router();
  router.use(submissionFilesRouter(db));
  router.use(submissionReviewRouter(db));
  const service = new ExerciseService(db);
  const audit = new DrizzleAuditService(db);

  /** GET /api/v1/exercises — client chỉ thấy bài của chính mình. */
  router.get(
    '/',
    requireAuth,
    ALL_ROLES,
    validate({ query: listSchema }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof listSchema> }).validatedQuery;

      // Client KHÔNG được xem bài của người khác — ép `clientId` = chính mình
      // và **bỏ qua** `q.clientId` từ query string (nếu không thì client có thể
      // tự chỉ định id người khác và đọc được dữ liệu).
      const role = req.user!.role;
      const clientId = role === 'client' ? req.user!.id : q.clientId;

      // Therapist chỉ thấy bài của bệnh nhân đã được giám sát viên gán cho mình
      // (bệnh nhân chưa duyệt không được lộ). Supervisor/admin xem toàn bộ.
      const filter = {
        clientId,
        status: q.status,
        counselorScopeId: role === 'therapist' ? req.user!.id : undefined,
        limit: q.limit,
        page: q.page,
        search: q.search,
        sessionNumber: q.sessionNumber,
        ids: q.ids,
      };
      // Đếm + lấy trang chạy song song: FE cần `total` để dựng `ListPagination`
      // và `counts` để hiện "x/y bài đã hoàn thành" trên toàn bộ danh sách.
      const [rows, total, counts] = await Promise.all([
        service.list(filter),
        service.count(filter),
        service.counts(filter),
      ]);

      // Tên bệnh nhân do service dựng sẵn ở dạng `Biệt danh (@mã)` — không
      // mask thêm ở route (mask lần 2 sẽ phá vỡ chuỗi đã đúng).
      res.json({
        exercises: rows,
        total,
        counts,
        page: q.page,
        limit: q.limit,
        hasMore: q.page * q.limit < total,
      });
    }),
  );

  /** POST /api/v1/exercises — counselor gán bài tập. */
  router.post(
    '/',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ body: createSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createSchema>;
      const created = await service.create({
        clientId: body.clientId,
        counselorId: req.user?.id ?? null,
        title: body.title,
        description: body.description ?? null,
        materials: body.materials,
        dueDate: body.dueDate ?? null,
        allowLateSubmission: body.allowLateSubmission,
        sessionId: body.sessionId ?? null,
        worksheetSnapshot: body.worksheetSnapshot ?? null,
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'exercise',
        entityId: created.id,
        metadata: { clientId: body.clientId },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      if (body.rubric?.length)
        await db
          .insert(exerciseRubrics)
          .values({ exerciseId: created.id, criteria: JSON.stringify(body.rubric) });
      try {
        await new NotificationService(db).dispatch('exercise_assigned', {
          userId: created.clientId,
          actorId: req.user!.id,
          actionUrl: `/client/exercises?exerciseId=${encodeURIComponent(created.id)}`,
          data: { exerciseId: created.id, dueDate: created.dueDate },
        });
      } catch (err) {
        logger.error({ err, exerciseId: created.id }, 'Assignment notification failed');
      }
      res.status(201).json(created);
    }),
  );

  /**
   * PATCH /api/v1/exercises/:id — tham vấn viên sửa bài tập mình giao.
   *
   * Chỉ sửa được `title` / `description` / `dueDate` / `allowLateSubmission` /
   * `materials` / `rubric` / `worksheetSnapshot`. Bài đã nộp giữ nguyên
   * `answer` / `submittedAt` / điểm đã chấm; `worksheetSnapshot` và `rubric`
   * bị **khoá** vì chúng là thoả thuận với bài nộp cũ.
   *
   * Sau khi sửa thành công → bệnh nhân nhận **một** thông báo in-app
   * (`exercise_updated`) + email/web-push theo ma trận kênh. Nội dung thông
   * báo chỉ có id / tiêu đề / hạn nộp — **không** có nội dung bài, mô tả hay
   * danh tính bệnh nhân.
   */
  router.patch(
    '/:id',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ body: updateSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof updateSchema>;

      /**
       * Tiêu chí chấm là hợp đồng với bài nộp: chấm theo rubric đã chốt. Đã có
       * bài nộp thì không đổi được nữa — cùng lý do với `worksheetSnapshot`
       * (xem `submissionReview.routes.ts` PUT rubric). Kiểm tra **trước** khi
       * update để không ghi nửa vời.
       */
      if (body.rubric !== undefined) {
        const versions = await db
          .select({ id: exerciseVersions.id })
          .from(exerciseVersions)
          .where(eq(exerciseVersions.exerciseId, id));
        if (versions.length)
          throw AppError.conflict('Không đổi tiêu chí chấm sau khi đã có bài nộp.');
      }

      const updated = await service.update(id, {
        actor: { id: req.user!.id, role: req.user!.role },
        title: body.title,
        description: body.description,
        dueDate: body.dueDate,
        allowLateSubmission: body.allowLateSubmission,
        materials: body.materials,
        worksheetSnapshot: body.worksheetSnapshot,
      });

      // Rubric nằm ở bảng riêng — ghi sau khi update bài thành công.
      if (body.rubric !== undefined) {
        await db.transaction(async (tx) => {
          await tx.delete(exerciseRubrics).where(eq(exerciseRubrics.exerciseId, updated.id));
          if (body.rubric && body.rubric.length) {
            await tx
              .insert(exerciseRubrics)
              .values({ exerciseId: updated.id, criteria: JSON.stringify(body.rubric) });
          }
        });
      }

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'update',
        entity: 'exercise',
        entityId: updated.id,
        metadata: { clientId: updated.clientId },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      // Thông báo chỉ gửi **sau** khi mutation thành công → đúng 1 lần.
      // Lỗi thông báo không được làm fail request (mutation đã xong).
      try {
        await new NotificationService(db).dispatch('exercise_updated', {
          userId: updated.clientId,
          actorId: req.user!.id,
          actionUrl: `/client/exercises?exerciseId=${encodeURIComponent(updated.id)}`,
          data: {
            exerciseId: updated.id,
            exerciseTitle: updated.title,
            dueDate: updated.dueDate,
          },
        });
      } catch (err) {
        logger.error({ err, exerciseId: updated.id }, 'Assignment update notification failed');
      }
      res.json(updated);
    }),
  );

  /**
   * DELETE /api/v1/exercises/:id — tham vấn viên xoá bài tập mình giao.
   *
   * **Xoá mềm**: set `exercises.deleted_at`. Bài đã nộp giữ nguyên `answer` /
   * `submittedAt` / điểm và toàn bộ `exercise_versions` — lịch sử lâm sàng
   * không bị mất (và không vi phạm FK `exercise_versions.exercise_id`).
   *
   * Sau khi xoá thành công → bệnh nhân nhận **một** thông báo in-app
   * (`exercise_deleted`).
   */
  router.delete(
    '/:id',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;

      const deleted = await service.softDelete(id, {
        actor: { id: req.user!.id, role: req.user!.role },
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'delete',
        entity: 'exercise',
        entityId: deleted.id,
        metadata: { clientId: deleted.clientId },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      try {
        await new NotificationService(db).dispatch('exercise_deleted', {
          userId: deleted.clientId,
          actorId: req.user!.id,
          actionUrl: '/client/exercises',
          data: {
            exerciseId: deleted.id,
            exerciseTitle: deleted.title,
          },
        });
      } catch (err) {
        logger.error({ err, exerciseId: deleted.id }, 'Assignment delete notification failed');
      }
      res.json({ deleted: true, id: deleted.id });
    }),
  );

  /** POST /api/v1/exercises/:id/submit — bệnh nhân nộp bài. */
  router.post(
    '/:id/submit',
    requireAuth,
    ALL_ROLES,
    clinicalLimiter,
    validate({ body: submitSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof submitSchema>;
      await exerciseAccess(db, id, req.user!);
      const versions = await db
        .select({ id: exerciseVersions.id })
        .from(exerciseVersions)
        .where(eq(exerciseVersions.exerciseId, id));
      if (versions.length)
        throw AppError.validation({}, 'Vui lòng nộp lại theo phiên bản bài làm.');

      // Counselor cũng nộp được (quyền cũ cho phép `ALL_ROLES`): khi đó không
      // ép `clientId` để tránh chặn nhầm — ownership thuộc về client của bài.
      const exercise =
        req.user!.role === 'client'
          ? await service.submit(id, req.user!.id, body.answer)
          : await service.submitAsStaff(id, body.answer);

      if (req.user!.role === 'client' && exercise.counselorId) {
        try {
          await new NotificationService(db).dispatch('exercise_submitted', {
            userId: exercise.counselorId,
            actorId: req.user!.id,
            actionUrl: `/therapist/assignments?exerciseId=${encodeURIComponent(exercise.id)}`,
            data: {
              exerciseId: exercise.id,
              exerciseTitle: exercise.title,
              clientId: exercise.clientId,
            },
          });
        } catch (err) {
          logger.error({ err, exerciseId: exercise.id }, 'Submission notification failed');
        }
      }
      res.json(exercise);
    }),
  );

  /** POST /api/v1/exercises/:id/grade — counselor chấm bài. */
  router.post(
    '/:id/grade',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ body: gradeSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof gradeSchema>;

      await exerciseAccess(db, id, req.user!);
      const versions = await db
        .select({ id: exerciseVersions.id })
        .from(exerciseVersions)
        .where(eq(exerciseVersions.exerciseId, id));
      if (versions.length)
        throw AppError.validation({}, 'Vui lòng chấm đúng phiên bản trong không gian chấm bài.');
      const graded = await service.grade(id, {
        score: body.score,
        feedback: body.feedback ?? null,
        graderId: req.user?.id ?? null,
      });

      res.json(graded);
    }),
  );

  /**
   * POST /api/v1/exercises/:id/request-resubmission — tham vấn viên yêu cầu
   * thân chủ nộp lại **bài nộp một lượt** (đường cũ, không có
   * `exercise_versions`).
   *
   * Bài nộp có phiên bản dùng `POST /:id/work/review` với `action: 'revision'`
   * — route đó gắn lý do vào đúng phiên bản đang chấm. Route này dành cho bài
   * cũ còn `exercises.answer`, để thao tác "yêu cầu nộp lại" có mặt ở cả hai
   * đường nộp thay vì chỉ một.
   */
  router.post(
    '/:id/request-resubmission',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ body: revisionSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as z.infer<typeof revisionSchema>;
      const updated = await service.requestRevision(id, {
        actor: { id: req.user!.id, role: req.user!.role },
        feedback: body.feedback,
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'update',
        entity: 'exercise',
        entityId: updated.id,
        metadata: { status: 'revision_requested', clientId: updated.clientId },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      try {
        await new NotificationService(db).dispatch('exercise_revision_requested', {
          userId: updated.clientId,
          actorId: req.user!.id,
          actionUrl: `/client/assignments/${encodeURIComponent(updated.id)}/work`,
          data: {
            exerciseId: updated.id,
            exerciseTitle: updated.title,
            reason: body.feedback.slice(0, 300),
          },
        });
      } catch (err) {
        logger.error(
          { err, exerciseId: updated.id },
          'Resubmission request notification failed',
        );
      }

      res.json(updated);
    }),
  );

  return router;
}
