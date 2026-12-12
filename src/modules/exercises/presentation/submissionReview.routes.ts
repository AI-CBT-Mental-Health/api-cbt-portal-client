import { Router } from 'express';
import { z } from 'zod';
type Review = z.infer<typeof reviewSchema>;
type Submission = z.infer<typeof submissionSchema>;
import { and, desc, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Db } from '../../../database/db.js';
import {
  curriculumSessions,
  exerciseVersions,
  exerciseRubrics,
  exerciseFiles,
  exercises,
  users,
} from '../../../database/drizzle/schema.js';
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';
import { parseMaterials } from '../../treatment/domain/sessionContent.js';
import { exerciseAccess } from '../application/submissionAccess.js';
import {
  reviewSchema,
  reviewScore,
  rubricSchema,
  submissionSchema,
} from '../domain/submissionPolicy.js';
import {
  parseWorksheetSnapshot,
  validateWorksheetRows,
  worksheetSubmissionSchema,
} from '../domain/worksheetAssignment.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { AppError } from '../../../core/errors/AppError.js';
import { logger } from '../../../core/logger/logger.js';
import { NotificationService } from '../../notifications/domain/notificationService.js';
import { WorksheetReviewService } from '../application/worksheetReviewService.js';
import { reviewDraftRequestSchema } from '../domain/worksheetReviewPolicy.js';

/**
 * Body bài nộp — **hai dạng** được chấp nhận:
 *
 * 1. Tệp: `{ html?, text?, attachments }` — schema `submissionSchema` (bắt
 *    buộc có ít nhất một tệp).
 * 2. Worksheet có cấu trúc: `{ worksheetRows }` — schema
 *    `worksheetSubmissionSchema`. Chỉ hợp lệ khi bài giao **có** snapshot
 *    worksheet; validate theo snapshot đó (xem `validateWorksheetRows`).
 *
 * `submissionPolicy.ts` thuộc agent AI khác nên ta **không** sửa nó — dạng
 * worksheet dùng schema riêng ở `worksheetAssignment.ts`.
 */
const workSubmissionSchema = z.union([submissionSchema, worksheetSubmissionSchema]);

/** Phân biệt 2 dạng bài nộp mà không cần parse lại body. */
function isWorksheetSubmission(body: unknown): body is { worksheetRows: unknown[] } {
  return (
    typeof body === 'object' && body !== null && 'worksheetRows' in body && !('attachments' in body)
  );
}

/**
 * Tên hiển thị của người nộp — `Biệt danh (@mã)`, không bao giờ là tên pháp lý.
 *
 * Trả `null` khi user đã bị xoá cứng (bài tập vẫn còn trong lịch sử lâm sàng);
 * FE hiện nhãn trung tính thay vì tên rỗng.
 */
async function clientNameOf(db: Db, clientId: string): Promise<string | null> {
  const [row] = await db
    .select({ nickname: users.nickname, uniqueCode: users.uniqueCode })
    .from(users)
    .where(eq(users.id, clientId));
  return row ? formatDisplayIdentity(row.nickname, row.uniqueCode) : null;
}

/** Số buổi trong chương trình — `null` khi bài không gắn buổi hoặc buổi đã xoá. */
async function sessionContextOf(
  db: Db,
  sessionId: string,
): Promise<{ number: number; curriculumId: string } | null> {
  const [row] = await db
    .select({ number: curriculumSessions.number, curriculumId: curriculumSessions.curriculumId })
    .from(curriculumSessions)
    .where(and(eq(curriculumSessions.id, sessionId), isNull(curriculumSessions.deletedAt)));
  return row ?? null;
}

export function submissionReviewRouter(db: Db): Router {
  const router = Router();
  router.use(requireAuth, clinicalLimiter);
  router.get(
    '/:id/work',
    asyncHandler(async (req, res) => {
      const exercise = await exerciseAccess(db, req.params.id as string, req.user!);
      const versions = await db
        .select()
        .from(exerciseVersions)
        .where(eq(exerciseVersions.exerciseId, exercise.id))
        .orderBy(desc(exerciseVersions.version));
      const [rubric] = await db
        .select()
        .from(exerciseRubrics)
        .where(eq(exerciseRubrics.exerciseId, exercise.id));
      const files = await db
        .select({
          id: exerciseFiles.id,
          name: exerciseFiles.name,
          mime: exerciseFiles.mime,
          size: exerciseFiles.size,
        })
        .from(exerciseFiles)
        .where(eq(exerciseFiles.exerciseId, exercise.id));

      /**
       * Ngữ cảnh hiển thị cho trang chấm bài riêng của tham vấn viên: tên thân
       * chủ (đúng chuẩn `Biệt danh (@mã)`, không phải tên pháp lý) và ngữ cảnh
       * chương trình (`courseId` + `sessionNumber`). Trang danh sách đã có các
       * field này từ `GET /exercises`, nhưng trang chi tiết mở bằng URL trực
       * tiếp thì không — và không nên bắt FE gọi thêm request chỉ để lấy nhãn.
       *
       * Mọi role đều nhận `clientName`: client xem lại bài của chính mình nên
       * đây là tên của họ; tham vấn viên đã qua `exerciseAccess` (chỉ chủ bài).
       */
      const clientName = await clientNameOf(db, exercise.clientId);
      const session = exercise.sessionId ? await sessionContextOf(db, exercise.sessionId) : null;
      const sessionNumber = session?.number ?? null;
      const courseId = session?.curriculumId ?? null;
      res.set('Cache-Control', 'private, no-store');
      res.json({
        assignment: {
          id: exercise.id,
          title: exercise.title,
          description: exercise.description,
          dueDate: exercise.dueDate,
          status: exercise.status,
          /**
           * Tài liệu đính kèm + chính sách nộp trễ: trang sửa chi tiết đề bài
           * dựng lại đúng form soạn bài từ những field này, nên phải trả kèm.
           */
          materials: parseMaterials(exercise.materials),
          allowLateSubmission: exercise.allowLateSubmission,
          createdAt: exercise.createdAt,
          updatedAt: exercise.updatedAt,
          /**
           * Danh tính người nộp theo đúng chính sách hiển thị
           * (`Biệt danh (@mã)`) — không bao giờ là tên pháp lý.
           */
          clientId: exercise.clientId,
          clientName,
          counselorId: exercise.counselorId,
          sessionId: exercise.sessionId,
          sessionNumber,
          courseId,
          answer: exercise.answer ? (JSON.parse(exercise.answer) as unknown) : null,
          submittedAt: exercise.submittedAt,
          /** Điểm + nhận xét đã công bố (bài nộp một lượt kiểu cũ). */
          gradeScore: exercise.gradeScore,
          gradeFeedback: exercise.gradeFeedback,
          /**
           * Ảnh chụp worksheet lúc giao — FE dựng form có cấu trúc từ đây.
           * `null` khi bài tập chỉ nộp tệp.
           */
          worksheetSnapshot: parseWorksheetSnapshot(exercise.worksheetSnapshot),
        },
        rubric: rubric ? rubricSchema.parse(JSON.parse(rubric.criteria)) : [],
        files,
        versions: versions.map((v) => {
          const review = v.review ? (JSON.parse(v.review) as Review) : null;
          return {
            ...v,
            answer: JSON.parse(v.answer) as Submission,
            review: req.user!.role === 'client' && review?.action === 'draft' ? null : review,
          };
        }),
      });
    }),
  );
  router.put(
    '/:id/work/rubric',
    validate({ body: rubricSchema }),
    asyncHandler(async (req, res) => {
      const exercise = await exerciseAccess(db, req.params.id as string, req.user!);
      if (req.user!.role !== 'therapist' || exercise.counselorId !== req.user!.id)
        throw AppError.forbidden();
      const prior = await db
        .select()
        .from(exerciseVersions)
        .where(eq(exerciseVersions.exerciseId, exercise.id));
      if (prior.length) throw AppError.validation({}, 'Không đổi tiêu chí sau khi đã có bài nộp.');
      await db.transaction(async (tx) => {
        await tx.delete(exerciseRubrics).where(eq(exerciseRubrics.exerciseId, exercise.id));
        await tx
          .insert(exerciseRubrics)
          .values({ exerciseId: exercise.id, criteria: JSON.stringify(req.body) });
      });
      res.json({ saved: true });
    }),
  );
  router.post(
    '/:id/work',
    validate({ body: workSubmissionSchema }),
    asyncHandler(async (req, res) => {
      const exercise = await exerciseAccess(db, req.params.id as string, req.user!);
      if (req.user!.role !== 'client') throw AppError.forbidden();
      /**
       * Bài đang `revision_requested` là tham vấn viên **yêu cầu** thân chủ nộp
       * lại — không được chặn bằng hạn nộp gốc, nếu không thân chủ bị khoá
       * đúng lúc cần sửa bài.
       */
      if (
        exercise.status !== 'revision_requested' &&
        exercise.allowLateSubmission === false &&
        exercise.dueDate &&
        Date.now() > new Date(`${exercise.dueDate}T23:59:59.999+07:00`).getTime()
      )
        throw AppError.forbidden('Đã hết hạn nộp bài.');
      /**
       * Nhánh worksheet: bài giao có snapshot → validate câu trả lời theo đúng
       * snapshot đó (bắt buộc đủ ô, số trong khoảng, đúng lựa chọn).
       *
       * Bài giao **không** có snapshot mà client gửi `worksheetRows` → từ chối,
       * vì không có schema để kiểm.
       */
      if (isWorksheetSubmission(req.body)) {
        const snapshot = parseWorksheetSnapshot(exercise.worksheetSnapshot);
        if (!snapshot) {
          throw AppError.validation(
            {},
            'Bài tập này không có worksheet có cấu trúc. Vui lòng tải tệp bài làm lên.',
          );
        }
        const validation = validateWorksheetRows(snapshot, req.body);
        if (!validation.valid) {
          throw AppError.validation({ worksheetRows: validation.errors }, validation.errors.join(' '));
        }
      }
      const body = workSubmissionSchema.parse(req.body);
      await db.transaction(
        async (tx) => {
          const versions = await tx
            .select()
            .from(exerciseVersions)
            .where(eq(exerciseVersions.exerciseId, exercise.id))
            .orderBy(desc(exerciseVersions.version));
          const latest = versions[0];
          for (const attachment of 'attachments' in body ? body.attachments : []) {
            const [file] = await tx
              .select({ id: exerciseFiles.id })
              .from(exerciseFiles)
              .where(
                and(
                  eq(exerciseFiles.id, attachment.id),
                  eq(exerciseFiles.exerciseId, exercise.id),
                  eq(exerciseFiles.ownerId, req.user!.id),
                ),
              );
            if (!file) throw AppError.forbidden('Tệp không thuộc bài làm này.');
          }
          const now = new Date().toISOString();
          await tx.insert(exerciseVersions).values({
            id: randomUUID(),
            exerciseId: exercise.id,
            version: (latest?.version || 0) + 1,
            answer: JSON.stringify(body),
            submittedAt: now,
          });
          await tx
            .update(exercises)
            .set({
              answer: JSON.stringify(body),
              submittedAt: now,
              status: 'submitted',
              gradeScore: null,
              gradeFeedback: null,
              gradedBy: null,
              updatedAt: now,
            })
            .where(eq(exercises.id, exercise.id));
        },
        { isolationLevel: 'serializable' },
      );
      if (exercise.counselorId) {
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
      res.status(201).json({ submitted: true });
    }),
  );
  router.delete(
    '/:id/work',
    asyncHandler(async (req, res) => {
      const exercise = await exerciseAccess(db, req.params.id as string, req.user!);
      if (req.user!.role !== 'client') throw AppError.forbidden();
      await db.transaction(
        async (tx) => {
          await tx.delete(exerciseVersions).where(eq(exerciseVersions.exerciseId, exercise.id));
          await tx
            .update(exercises)
            .set({
              answer: null,
              submittedAt: null,
              status: 'assigned',
              gradeScore: null,
              gradeFeedback: null,
              gradedBy: null,
              updatedAt: new Date().toISOString(),
            })
            .where(eq(exercises.id, exercise.id));
        },
        { isolationLevel: 'serializable' },
      );
      res.json({ withdrawn: true });
    }),
  );
  /**
   * Soạn **bản nháp** phản hồi bằng AI cho một phiên bản bài nộp.
   *
   * Đây là endpoint **chỉ đọc**: nó không ghi `exercise_versions.review`, không
   * đổi `exercises.status`, không đặt điểm và không gửi thông báo. Bản nháp
   * trả về cho tham vấn viên đọc và sửa; lưu kết quả thật vẫn là
   * `POST /:id/work/review`.
   *
   * `version` là bắt buộc: bản nháp gắn với đúng phiên bản bài nộp đang mở,
   * không phải "bài mới nhất" — tránh việc tham vấn viên duyệt nhầm phiên bản
   * khác khi bệnh nhân vừa nộp lại.
   */
  router.post(
    '/:id/work/review/ai-draft',
    validate({ body: reviewDraftRequestSchema }),
    asyncHandler(async (req, res) => {
      const body = reviewDraftRequestSchema.parse(req.body);
      // Chặn ở route trước khi gọi service: bệnh nhân không tự xem lại bài
      // của mình qua AI, và tham vấn viên khác không xem bài ngoài phạm vi
      // phụ trách của mình.
      if (req.user!.role !== 'therapist') throw AppError.forbidden();
      const exercise = await exerciseAccess(db, req.params.id as string, req.user!);
      if (exercise.counselorId !== req.user!.id)
        throw AppError.forbidden('Bài tập này không thuộc phạm vi phụ trách của bạn.');
      const result = await new WorksheetReviewService(db).draft({
        actor: { id: req.user!.id, role: req.user!.role },
        exerciseId: exercise.id,
        version: body.version,
      });
      res.set('Cache-Control', 'private, no-store');
      res.json({ draft: result });
    }),
  );
  router.post(
    '/:id/work/review',
    validate({ body: reviewSchema }),
    asyncHandler(async (req, res) => {
      const exercise = await exerciseAccess(db, req.params.id as string, req.user!);
      if (req.user!.role !== 'therapist' || exercise.counselorId !== req.user!.id)
        throw AppError.forbidden();
      const body = reviewSchema.parse(req.body);
      /**
       * Yêu cầu nộp lại **phải kèm lý do**: thân chủ cần biết sửa gì (lạc đề,
       * thiếu cột, sai yêu cầu…). Không có lý do thì yêu cầu vô nghĩa.
       */
      if (body.action === 'revision' && !body.feedback.trim())
        throw AppError.validation({}, 'Vui lòng nêu lý do cần nộp lại bài.');
      await db.transaction(async (tx) => {
        const [latest] = await tx
          .select()
          .from(exerciseVersions)
          .where(eq(exerciseVersions.exerciseId, exercise.id))
          .orderBy(desc(exerciseVersions.version));
        if (!latest || latest.version !== body.version)
          throw AppError.conflict('Bài nộp đã thay đổi. Vui lòng tải lại.');
        if (latest.review && (JSON.parse(latest.review) as Review).action !== 'draft')
          throw AppError.validation({}, 'Kết quả đã công bố được giữ nguyên trong lịch sử.');
        const attachmentIds = ((JSON.parse(latest.answer) as Submission).attachments || []).map(
          (file) => file.id,
        );
        if (body.comments.some((comment) => !attachmentIds.includes(comment.fileId)))
          throw AppError.validation({}, 'Phản hồi phải thuộc tệp của phiên bản đang chấm.');
        const [rubric] = await tx
          .select()
          .from(exerciseRubrics)
          .where(eq(exerciseRubrics.exerciseId, exercise.id));
        const criteria = rubric ? rubricSchema.parse(JSON.parse(rubric.criteria)) : [];
        const score =
          criteria.length && body.action === 'publish'
            ? reviewScore(criteria, body.criteria)
            : body.score;
        await tx
          .update(exerciseVersions)
          .set({
            review: JSON.stringify({
              ...body,
              score,
              reviewerId: req.user!.id,
              reviewedAt: new Date().toISOString(),
            }),
          })
          .where(eq(exerciseVersions.id, latest.id));
        if (body.action !== 'draft')
          await tx
            .update(exercises)
            .set({
              /**
               * `publish` → đã chấm; `revision` → **chờ thân chủ nộp lại**;
               * `draft` không đổi trạng thái nên không tới được nhánh này.
               *
               * `revision` từng set `submitted` → thân chủ thấy bài "đã nộp"
               * và mất dấu là mình phải làm lại.
               */
              status:
                body.action === 'publish'
                  ? 'graded'
                  : body.action === 'revision'
                    ? 'revision_requested'
                    : 'submitted',
              gradeScore: body.action === 'publish' ? score : null,
              gradeFeedback: body.feedback,
              gradedBy: req.user!.id,
              updatedAt: new Date().toISOString(),
            })
            .where(eq(exercises.id, exercise.id));
      });

      /**
       * Thông báo gửi **sau** khi transaction commit — chỉ khi thực sự có yêu
       * cầu nộp lại, và lỗi thông báo không được làm fail thao tác đã ghi DB.
       */
      if (body.action === 'revision' && exercise.clientId) {
        try {
          await new NotificationService(db).dispatch('exercise_revision_requested', {
            userId: exercise.clientId,
            actorId: req.user!.id,
            actionUrl: `/client/assignments/${encodeURIComponent(exercise.id)}/work`,
            data: {
              exerciseId: exercise.id,
              exerciseTitle: exercise.title,
              reason: body.feedback.slice(0, 300),
            },
          });
        } catch (err) {
          logger.error({ err, exerciseId: exercise.id }, 'Resubmission request notification failed');
        }
      }

      res.json({ saved: true });
    }),
  );
  return router;
}
