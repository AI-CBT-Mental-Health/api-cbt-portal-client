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
import { z } from 'zod';
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { getSessionRoom } from '../application/getSessionRoom.js';

const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');

const paramsSchema = z.object({
  id: z.string().min(1).max(64),
});

export function createSessionRoomRouter(dataSource: DataSource): Router {
  const router = Router();
  const audit = new AuditService(dataSource);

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

      const payload = await getSessionRoom(dataSource, id, {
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