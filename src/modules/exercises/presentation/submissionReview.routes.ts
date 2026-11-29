import { Router } from 'express';
import type { z } from 'zod';
type Review = z.infer<typeof reviewSchema>;
type Submission = z.infer<typeof submissionSchema>;
import { and, desc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Db } from '../../../database/db.js';
import {
  exerciseVersions,
  exerciseRubrics,
  exerciseFiles,
  exercises,
} from '../../../database/drizzle/schema.js';
import { exerciseAccess } from '../application/submissionAccess.js';
import {
  reviewSchema,
  reviewScore,
  rubricSchema,
  submissionSchema,
} from '../domain/submissionPolicy.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { AppError } from '../../../core/errors/AppError.js';
import { logger } from '../../../core/logger/logger.js';
import { NotificationService } from '../../notifications/domain/notificationService.js';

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
      res.set('Cache-Control', 'private, no-store');
      res.json({
        assignment: {
          title: exercise.title,
          description: exercise.description,
          dueDate: exercise.dueDate,
          status: exercise.status,
          answer: exercise.answer ? JSON.parse(exercise.answer) : null,
          submittedAt: exercise.submittedAt,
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
    validate({ body: submissionSchema }),
    asyncHandler(async (req, res) => {
      const exercise = await exerciseAccess(db, req.params.id as string, req.user!);
      if (req.user!.role !== 'client') throw AppError.forbidden();
      if (
        exercise.allowLateSubmission === false &&
        exercise.dueDate &&
        Date.now() > new Date(`${exercise.dueDate}T23:59:59.999+07:00`).getTime()
      )
        throw AppError.forbidden('Đã hết hạn nộp bài.');
      const body = submissionSchema.parse(req.body);
      await db.transaction(
        async (tx) => {
          const versions = await tx
            .select()
            .from(exerciseVersions)
            .where(eq(exerciseVersions.exerciseId, exercise.id))
            .orderBy(desc(exerciseVersions.version));
          const latest = versions[0];
          for (const attachment of body.attachments) {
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
  router.post(
    '/:id/work/review',
    validate({ body: reviewSchema }),
    asyncHandler(async (req, res) => {
      const exercise = await exerciseAccess(db, req.params.id as string, req.user!);
      if (req.user!.role !== 'therapist' || exercise.counselorId !== req.user!.id)
        throw AppError.forbidden();
      const body = reviewSchema.parse(req.body);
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
              status: body.action === 'publish' ? 'graded' : 'submitted',
              gradeScore: body.action === 'publish' ? score : null,
              gradeFeedback: body.feedback,
              gradedBy: req.user!.id,
              updatedAt: new Date().toISOString(),
            })
            .where(eq(exercises.id, exercise.id));
      });
      res.json({ saved: true });
    }),
  );
  return router;
}
