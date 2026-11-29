/**
 * Session Room — aggregate endpoint cho Phòng phiên của tham vấn viên.
 *
 * Mount tại `/api/v1/sessions` (KHONG phai `/schedule/sessions` — tách riêng
 * vi aggregate span nhieu bang nen khong thuoc thag thuong CRUD scope cua
 * therapy-sessions module).
 *
 * RBAC:
 *  - Therapist: chi xem buoi cua minh (ownership check trong service).
 *  - Supervisor / Admin: xem tat ca.
 *  - Client: chan o middleware (roleGuard).
 */
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { sessionRooms } from '../../../database/drizzle/schema.js';
import { ChatService } from '../../chat/domain/chatService.js';
import { recordingRouter } from './recording.routes.js';
import { learningProgressRouter } from './learningProgress.routes.js';
import { clientLearning } from '../application/clientLearning.js';
import { LearningRoomService } from '../application/learningRoomService.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { z } from 'zod';
import { type Db } from '../../../database/db.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { getSessionRoom } from '../application/getSessionRoom.js';
import { listSessionInspections, inspectSession } from '../application/sessionInspection.js';

const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');

const paramsSchema = z.object({
  id: z.string().min(1).max(64),
});

export function createSessionRoomRouter(db: Db): Router {
  const router = Router();
  router.use(recordingRouter(db));
  router.use(learningProgressRouter(db));
  const audit = new AuditService(db);
  const learning = new LearningRoomService(db);
  const inspectionQuery = z.object({
    search: z.string().trim().max(200).optional(),
    status: z.enum(['scheduled', 'in_progress', 'completed', 'cancelled', 'no-show']).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  });
  router.get(
    '/inspections',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    validate({ query: inspectionQuery }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof inspectionQuery> })
        .validatedQuery;
      res.json(
        await listSessionInspections(db, req.user!, {
          ...q,
          from: q.from?.toISOString(),
          to: q.to?.toISOString(),
        }),
      );
    }),
  );
  router.get(
    '/inspections/:id',
    requireAuth,
    roleGuard('supervisor', 'admin'),
    validate({ params: paramsSchema }),
    asyncHandler(async (req, res) => {
      res.json(await inspectSession(db, req.params.id as string, req.user!));
    }),
  );
  router.get(
    '/thread/:threadId/context',
    requireAuth,
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const threadId = req.params.threadId as string;
      await new ChatService(db).assertCanRead(threadId, req.user!.id, req.user!.role);
      const [room] = await db
        .select()
        .from(sessionRooms)
        .where(eq(sessionRooms.chatThreadId, threadId));
      if (!room) {
        res.json({ sessionId: null });
        return;
      }
      const context = await learning.get(room.therapySessionId, req.user!);
      res.json({
        sessionId: room.therapySessionId,
        closesAt: context.closesAt,
        canInteract: context.canInteract,
      });
    }),
  );
  router.get(
    '/learning/:id',
    requireAuth,
    clinicalLimiter,
    validate({ params: paramsSchema }),
    asyncHandler(async (req, res) => {
      res.json(await clientLearning(db, req.params.id as string, req.user!));
    }),
  );
  router.post(
    '/:id/room',
    requireAuth,
    clinicalLimiter,
    validate({ params: paramsSchema }),
    asyncHandler(async (req, res) => {
      res.json(await learning.get(req.params.id as string, req.user!));
    }),
  );

  /**
   * GET /api/v1/sessions/:id
   *
   * Response 200: SessionRoomPayload
   * Error:
   *  - 401: chua dang nhap
   *  - 403: therapist khong phai chu so huu buoi
   *  - 404: session khong ton tai
   *  - 422: :id khong hop le (handled by `validate`)
   */
  router.get(
    '/:id',
    requireAuth,
    COUNSELOR_UP,
    validate({ params: paramsSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as z.infer<typeof paramsSchema>;

      // requireAuth đảm bảo req.user tồn tại — narrow cho compiler.
      const user = req.user!;

      const payload = await getSessionRoom(db, id, {
        user: { id: user.id, role: user.role },
      });

      // Audit chi ghi metadata (id + role nguoi xem) — KHONG ghi notes lam sang.
      await audit.record({
        actorId: user.id,
        action: 'view',
        entity: 'session_room',
        entityId: id,
        metadata: {
          viewerRole: user.role,
          hasCurriculumContext: payload.curriculumContext !== null,
          phq9AssessmentsCount: payload.clientProgress.phq9Trend.length,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.json(payload);
    }),
  );

  return router;
}
