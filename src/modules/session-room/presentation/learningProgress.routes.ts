import { Router } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../../database/db.js';
import {
  enrollments,
  curriculumSessions,
  learningProgress,
} from '../../../database/drizzle/schema.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { AppError } from '../../../core/errors/AppError.js';

const bodySchema = z.object({
  materialId: z.string().min(1).max(500),
  position: z.number().int().min(0).max(86400),
  viewed: z.boolean(),
});
const paramsSchema = z.object({
  courseId: z.string().min(1).max(64),
  number: z.coerce.number().int().min(1).max(999),
});
export function learningProgressRouter(db: Db): Router {
  const router = Router();
  router.use(
    '/progress/:courseId/:number',
    requireAuth,
    clinicalLimiter,
    validate({ params: paramsSchema }),
    (req, _res, next) => {
      if (req.user!.role !== 'client') return next(AppError.forbidden());
      db.select({ id: enrollments.id })
        .from(enrollments)
        .where(
          and(
            eq(enrollments.clientId, req.user!.id),
            eq(enrollments.curriculumId, req.params.courseId as string),
            isNull(enrollments.deletedAt),
          ),
        )
        .then((rows) => (rows.length ? next() : next(AppError.forbidden())))
        .catch(next);
    },
  );
  router.get(
    '/progress/:courseId/:number',
    asyncHandler(async (req, res) => {
      res.json({
        materials: await db
          .select()
          .from(learningProgress)
          .where(
            and(
              eq(learningProgress.clientId, req.user!.id),
              eq(learningProgress.courseId, req.params.courseId as string),
              eq(learningProgress.sessionNumber, Number(req.params.number)),
            ),
          ),
      });
    }),
  );
  router.put(
    '/progress/:courseId/:number',
    validate({ body: bodySchema }),
    asyncHandler(async (req, res) => {
      const body = bodySchema.parse(req.body);
      const [lesson] = await db
        .select({ materials: curriculumSessions.materials })
        .from(curriculumSessions)
        .where(
          and(
            eq(curriculumSessions.curriculumId, req.params.courseId as string),
            eq(curriculumSessions.number, Number(req.params.number)),
            isNull(curriculumSessions.deletedAt),
          ),
        );
      const materials = JSON.parse(lesson?.materials || '[]') as {
        id?: string;
        publicId?: string;
        url: string;
      }[];
      if (!materials.some((m) => (m.id || m.publicId || m.url) === body.materialId))
        throw AppError.validation({}, 'Học liệu không thuộc buổi này.');
      const condition = and(
        eq(learningProgress.clientId, req.user!.id),
        eq(learningProgress.courseId, req.params.courseId as string),
        eq(learningProgress.sessionNumber, Number(req.params.number)),
        eq(learningProgress.materialId, body.materialId),
      );
      await db.transaction(async (tx) => {
        const [existing] = await tx.select().from(learningProgress).where(condition);
        const values = {
          position: body.position,
          viewed: body.viewed || !!existing?.viewed ? 1 : 0,
        };
        if (existing) await tx.update(learningProgress).set(values).where(condition);
        else
          await tx
            .insert(learningProgress)
            .values({
              clientId: req.user!.id,
              courseId: req.params.courseId as string,
              sessionNumber: Number(req.params.number),
              materialId: body.materialId,
              ...values,
            });
      });
      res.json({ saved: true });
    }),
  );
  return router;
}
