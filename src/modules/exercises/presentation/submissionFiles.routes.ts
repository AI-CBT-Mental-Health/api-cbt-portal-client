import { Router } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import { exerciseFiles } from '../../../database/drizzle/schema.js';
import { exerciseAccess } from '../application/submissionAccess.js';
import { AppError } from '../../../core/errors/AppError.js';
import { asyncHandler } from '../../../core/http/validate.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';

const TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'video/mp4',
  'video/webm',
  'image/jpeg',
  'image/png',
  'text/plain',
]);

export function submissionFilesRouter(db: Db): Router {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  });
  // Authorization runs before multipart buffering.
  router.post(
    '/:id/files',
    requireAuth,
    clinicalLimiter,
    (req, res, next) => {
      exerciseAccess(db, req.params.id as string, req.user!)
        .then((exercise) => {
          if (req.user!.role !== 'client') return next(AppError.forbidden());
          if (
            exercise.allowLateSubmission === false &&
            exercise.dueDate &&
            Date.now() > new Date(`${exercise.dueDate}T23:59:59.999+07:00`).getTime()
          )
            return next(AppError.forbidden('Đã hết hạn nộp bài.'));
          upload.single('file')(req, res, next);
        })
        .catch(next);
    },
    asyncHandler(async (req, res) => {
      const file = req.file;
      if (!file || !TYPES.has(file.mimetype))
        throw AppError.validation({}, 'Định dạng tệp chưa được hỗ trợ.');
      const detected = await fileTypeFromBuffer(file.buffer);
      const extension = file.originalname.split('.').at(-1)?.toLowerCase();
      if (file.mimetype === 'text/plain') {
        if (extension !== 'txt' || file.buffer.includes(0))
          throw AppError.validation({}, 'Tệp văn bản không hợp lệ.');
      } else if (
        !detected ||
        detected.mime !== file.mimetype ||
        ![detected.ext, ...(detected.ext === 'jpg' ? ['jpeg'] : [])].includes(extension || '')
      ) {
        throw AppError.validation({}, 'Nội dung tệp không khớp định dạng đã chọn.');
      }
      const id = randomUUID();
      await db
        .insert(exerciseFiles)
        .values({
          id,
          exerciseId: req.params.id as string,
          ownerId: req.user!.id,
          name: file.originalname.slice(0, 255),
          mime: file.mimetype,
          size: file.size,
          content: file.buffer,
        });
      res.status(201).json({ id, name: file.originalname, mime: file.mimetype, size: file.size });
    }),
  );
  router.get(
    '/:id/files/:fileId',
    requireAuth,
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const exercise = await exerciseAccess(db, req.params.id as string, req.user!);
      const [file] = await db
        .select()
        .from(exerciseFiles)
        .where(
          and(
            eq(exerciseFiles.id, req.params.fileId as string),
            eq(exerciseFiles.exerciseId, exercise.id),
          ),
        );
      if (!file) throw AppError.notFound('file');
      res.set({
        'Content-Type': file.mime,
        'Content-Length': String(file.size),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.send(file.content);
    }),
  );
  return router;
}
