import { Router } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import { chatVoiceFiles } from '../../../database/drizzle/tables/chatVoice.js';
import { ChatService } from '../domain/chatService.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { asyncHandler } from '../../../core/http/validate.js';
import { AppError } from '../../../core/errors/AppError.js';

export function chatVoiceRouter(db: Db): Router {
  const router = Router();
  const service = new ChatService(db);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 4 * 1024 * 1024, files: 1 },
  });
  router.post(
    '/threads/:id/voice',
    requireAuth,
    clinicalLimiter,
    asyncHandler(async (req, _res, next) => {
      await service.assertCanMessage(req.params.id as string, req.user!.id);
      next();
    }),
    upload.single('file'),
    asyncHandler(async (req, res) => {
      if (!req.file || req.file.mimetype !== 'application/octet-stream' || !req.file.size)
        throw AppError.validation({}, 'Bản ghi âm không hợp lệ.');
      const id = randomUUID();
      await db
        .insert(chatVoiceFiles)
        .values({
          id,
          threadId: req.params.id as string,
          ownerId: req.user!.id,
          mime: 'application/octet-stream',
          content: req.file.buffer,
        });
      res.status(201).json({ id });
    }),
  );
  router.get(
    '/threads/:id/voice/:fileId',
    requireAuth,
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      await service.assertCanRead(req.params.id as string, req.user!.id, req.user!.role);
      const [file] = await db
        .select()
        .from(chatVoiceFiles)
        .where(
          and(
            eq(chatVoiceFiles.id, req.params.fileId as string),
            eq(chatVoiceFiles.threadId, req.params.id as string),
          ),
        );
      if (!file) throw AppError.notFound();
      res.set({
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(file.content.length),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.send(file.content);
    }),
  );
  return router;
}
