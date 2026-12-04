import { Router } from 'express';
import multer from 'multer';
import { SessionRecordingService } from '../application/sessionRecordingService.js';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../../database/db.js';
import { sessionRooms, sessionRecordings, sessionCalls } from '../../../database/drizzle/schema.js';
import { requireAuth } from '../../auth/presentation/middleware.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { AppError } from '../../../core/errors/AppError.js';
import { LearningRoomService } from '../application/learningRoomService.js';
import { AuditService } from '../../audit/application/AuditService.js';

const recordingSchema = z.object({
  callId: z.string().uuid(),
  durationSeconds: z.coerce.number().int().min(0).max(14400),
});

export function recordingRouter(db: Db): Router {
  const router = Router();
  const service = new LearningRoomService(db);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 64 * 1024 * 1024, files: 1 },
  });
  router.post(
    '/:id/recordings',
    requireAuth,
    clinicalLimiter,
    upload.single('file'),
    validate({ body: recordingSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof recordingSchema>;
      const { session, observer } = await service.appointment(req.params.id as string, req.user!);
      if (
        observer ||
        !req.file ||
        req.file.mimetype.length > 64 ||
        !/^audio\/(webm|ogg|mp4)(;.*)?$/.test(req.file.mimetype)
      )
        throw AppError.forbidden('Bản ghi âm không hợp lệ.');
      const [room] = await db
        .select()
        .from(sessionRooms)
        .where(eq(sessionRooms.therapySessionId, session.id));
      if (!room) throw AppError.notFound();
      const [call] = await db
        .select()
        .from(sessionCalls)
        .where(and(eq(sessionCalls.id, body.callId), eq(sessionCalls.roomId, room.id)));
      if (!call) throw AppError.forbidden('Không có cuộc gọi phù hợp.');
      const saved = await new SessionRecordingService(db).save({
        roomId: room.id,
        callId: call.id,
        uploadedBy: req.user!.id,
        mime: req.file.mimetype,
        audio: req.file.buffer,
        durationSeconds: body.durationSeconds,
      });
      res.status(saved.created ? 201 : 200).json({ id: saved.id });
    }),
  );
  router.get(
    '/:id/recordings/:recordingId',
    requireAuth,
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      await service.appointment(req.params.id as string, req.user!);
      const [room] = await db
        .select()
        .from(sessionRooms)
        .where(eq(sessionRooms.therapySessionId, req.params.id as string));
      if (!room) throw AppError.notFound();
      const [recording] = await db
        .select()
        .from(sessionRecordings)
        .where(
          and(
            eq(sessionRecordings.id, req.params.recordingId as string),
            eq(sessionRecordings.roomId, room.id),
          ),
        );
      if (!recording) throw AppError.notFound();
      await new AuditService(db).record({
        actorId: req.user!.id,
        action: 'view',
        entity: 'session_recording',
        entityId: recording.id,
      });
      res.set({
        'Content-Type': recording.mime,
        'Cache-Control': 'private, no-store',
        'Content-Length': String(recording.audio.length),
      });
      res.send(recording.audio);
    }),
  );
  return router;
}
