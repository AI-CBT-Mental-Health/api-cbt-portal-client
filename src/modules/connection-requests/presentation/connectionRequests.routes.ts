/**
 * Connection requests router — workflow yeu cau ket noi client ↔ counselor.
 *
 * Quyết định thiết kế (ADR-001 §4.2):
 *  - POST `/api/v1/connection-requests` (client) — tao yeu cau.
 *  - GET  `/api/v1/connection-requests/me` (client) — cac yeu cau cua minh.
 *  - GET  `/api/v1/connection-requests/inbox` (therapist+) — counselor inbox.
 *  - POST `/api/v1/connection-requests/:id/accept` (therapist).
 *  - POST `/api/v1/connection-requests/:id/decline` (therapist).
 *  - POST `/api/v1/connection-requests/:id/cancel` (client).
 *
 * Phase 1 scope:
 *  - CRUD + state transitions + audit + Alert (khi counselor nhan request).
 *  - Validation domain (hard cap 3 pending).
 *  - Accept trigger cancel peer pending + set assigned_counselor_id.
 *  - KHONG goi LLM (Phase 4). Accept tra ve response that thiet ke de LLM
 *    sau nay chi can chen vao truoc khi commit session.
 *
 * Phase 3 bo sung (se sua accept): invite LLM tool-calling.
 * Phase 6 bo sung: Alert khi tao request (Phase 1 da co, nhung can finalize
 * title/description theo field client).
 */
import { Router } from 'express';
import { z } from 'zod';
import type { DataSource, Repository } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { clinicalLimiter, generalLimiter } from '../../../core/http/rateLimit.js';
import { AuditService } from '../../audit/application/AuditService.js';
import {
  Alert,
  ClientProfile,
  ConnectionRequest,
  User,
} from '../../../database/entities/index.js';
import {
  assertCanCancel,
  assertCanCreateRequest,
  assertCanRespond,
  generateConnectionRequestId,
  type ConnectionStatus,
} from '../domain/connectionRequestService.js';
import { pickAndCreateProposedSession } from '../application/slotPicker.js';

const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');
const CLIENT_ONLY = roleGuard('client');
const TRIAGE = roleGuard('supervisor', 'admin');

const createSchema = z.object({
  counselorId: z.string().min(1).max(64),
  message: z.string().max(1000).nullable().optional(),
  proposedAt: z.coerce.date().nullable().optional(),
});

const declineSchema = z.object({
  declineReason: z.string().min(1, 'Vui long nhap ly do tu choi').max(500),
});

const idParamSchema = z.object({
  id: z.string().min(1).max(64),
});

export function createConnectionRequestsRouter(dataSource: DataSource): Router {
  const router = Router();
  const requestRepo = dataSource.getRepository(ConnectionRequest);
  const userRepo = dataSource.getRepository(User);
  const clientProfileRepo = dataSource.getRepository(ClientProfile);
  const alertRepo = dataSource.getRepository(Alert);
  const audit = new AuditService(dataSource);

  /**
   * POST /api/v1/connection-requests
   * Client tao yeu cau ket noi moi den counselor.
   *
   * Validation:
   *  - Counselor phai ton tai + role='therapist'.
   *  - Client pending < 3 (hard cap).
   *  - Khong gui cho chinh minh.
   *
   * Side-effects:
   *  - Audit row (action='create').
   *  - Alert cho counselor (severity=medium, type='connection_request').
   *  - KHONG alert client (client la nguoi gui, biet ro).
   */
  router.post(
    '/',
    requireAuth,
    CLIENT_ONLY,
    validate({ body: createSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createSchema>;
      const clientId = req.user!.id;

      // Counselor ton tai + role=therapist?
      const counselor = await userRepo.findOne({
        where: { id: body.counselorId },
        relations: { counselorProfile: true },
      });
      if (!counselor || counselor.role !== 'therapist') {
        throw AppError.notFound('counselor');
      }

      // Client pending count.
      const currentPendingCount = await requestRepo.count({
        where: { clientId, status: 'pending' as ConnectionStatus },
      });

      // Client profile (de lay currentAssignedCounselorId optional).
      const profile = await clientProfileRepo.findOne({ where: { userId: clientId } });

      const validationMsg = assertCanCreateRequest({
        clientId,
        counselorId: body.counselorId,
        currentPendingCount,
        currentAssignedCounselorId: profile?.assignedCounselorId ?? null,
      });
      if (validationMsg) {
        throw new AppError(ERROR_CODES.CONFLICT, validationMsg);
      }

      const id = generateConnectionRequestId();
      const saved = await requestRepo.save(
        requestRepo.create({
          id,
          clientId,
          counselorId: body.counselorId,
          status: 'pending',
          message: body.message ?? null,
          proposedAt: body.proposedAt ?? null,
          respondedAt: null,
          declineReason: null,
          sessionId: null,
        }),
      );

      // Alert cho counselor biet co yeu cau moi.
      await alertRepo.save(
        alertRepo.create({
          id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          clientId,
          counselorId: body.counselorId,
          severity: 'medium',
          type: 'connection_request',
          title: `${req.user!.fullName} muon ket noi`,
          description: body.message ?? null,
          triggeredAt: new Date(),
          status: 'pending',
          assignedToId: body.counselorId,
        }),
      );

      await audit.record({
        actorId: clientId,
        action: 'create',
        entity: 'connection_request',
        entityId: saved.id,
        metadata: { counselorId: body.counselorId, hasMessage: !!body.message },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json(saved);
    }),
  );

  /**
   * GET /api/v1/connection-requests/me
   * Cac yeu cau cua chinh client.
   */
  router.get(
    '/me',
    requireAuth,
    CLIENT_ONLY,
    asyncHandler(async (req, res) => {
      const rows = await requestRepo.find({
        where: { clientId: req.user!.id },
        order: { createdAt: 'DESC' },
        relations: { counselor: true },
      });
      // Map ra shape gon cho FE.
      const items = rows.map((r) => ({
        id: r.id,
        counselorId: r.counselorId,
        counselorName: r.counselor?.fullName ?? null,
        status: r.status,
        message: r.message,
        proposedAt: r.proposedAt,
        respondedAt: r.respondedAt,
        declineReason: r.declineReason,
        sessionId: r.sessionId,
        createdAt: r.createdAt,
      }));
      res.json({ requests: items });
    }),
  );

  /**
   * GET /api/v1/connection-requests/inbox
   * Counselor: cac yeu cau den cho minh. Supervisor/admin: tat ca.
   */
  router.get(
    '/inbox',
    requireAuth,
    COUNSELOR_UP,
    asyncHandler(async (req, res) => {
      const role = req.user!.role;
      const where = role === 'therapist' ? { counselorId: req.user!.id } : {};
      const rows = await requestRepo.find({
        where: where as never,
        order: { createdAt: 'DESC' },
        relations: { client: true },
        take: 200,
      } as never);
      const items = rows.map((r) => ({
        id: r.id,
        clientId: r.clientId,
        clientName: r.client?.fullName ?? null,
        clientEmail: r.client?.email ?? null,
        status: r.status,
        message: r.message,
        proposedAt: r.proposedAt,
        respondedAt: r.respondedAt,
        declineReason: r.declineReason,
        sessionId: r.sessionId,
        createdAt: r.createdAt,
      }));
      res.json({ requests: items });
    }),
  );

  /**
   * POST /api/v1/connection-requests/:id/accept
   * Counselor accept yeu cau.
   *
   * Phase 1 implementation (khong LLM):
   *  - Set status=accepted, respondedAt=now.
   *  - Set `client_profiles.assigned_counselor_id` = counselorId.
   *  - Cancel peer pending khac CUNG CLIENT (status=cancelled, audit tung
   *    request qua metadata via='peer_accepted' + actorId=counselor).
   *  - Audit via='accept' tren request duoc accept.
   *  - Alert cho client (type=connection_accepted).
   *  - KHONG tao session (Phase 4 LLM se fill).
   *
   * Phase 3 finalize:
   *  - Audit tung peer-cancel (option A da chot voi user).
   *  - Response `{ request, peerCancelled: [...] }` de FE biet peer nao da
   *    bi anh huong.
   *  - Alert title/description tieng Viet tu populated counselorName.
   *
   * Phase 4 se rotate: invite LLM tool-calling truoc khi commit session.
   */
  router.post(
    '/:id/accept',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ params: idParamSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as { id: string };
      const actorId = req.user!.id;

      const request = await requestRepo.findOne({
        where: { id },
        relations: { counselor: true },
      });
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanRespond(request, actorId, 'accept');
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const now = new Date();
      const counselorName = request.counselor?.fullName ?? req.user!.fullName;

      // 1. Request -> accepted.
      await requestRepo.update(
        { id },
        { status: 'accepted', respondedAt: now, sessionId: null },
      );

      // 2. Cap nhat ClientProfile.assigned_counselor_id (single source of truth).
      await clientProfileRepo.update(
        { userId: request.clientId },
        { assignedCounselorId: request.counselorId },
      );

      // 3. Lay danh sach peer pending CUNG CLIENT truoc khi cancel, de audit
      //    tung request (option A — audit tung peer-cancel).
      const peerPending = await requestRepo
        .createQueryBuilder('cr')
        .select(['cr.id'])
        .where('cr.client_id = :cid', { cid: request.clientId })
        .andWhere('cr.id <> :id', { id })
        .andWhere("cr.status = 'pending'")
        .getMany();

      // 4. Cancel peer pending (query bulk update).
      if (peerPending.length > 0) {
        await requestRepo
          .createQueryBuilder()
          .update(ConnectionRequest)
          .set({ status: 'cancelled', respondedAt: now })
          .where('client_id = :cid', { cid: request.clientId })
          .andWhere('id <> :id', { id })
          .andWhere("status = 'pending'")
          .execute();

        // Audit tung peer-cancel (action='cancel', actor=counselor da accept,
        // via='peer_accepted' de phan biet voi client tu cancel).
        for (const peer of peerPending) {
          await audit.record({
            actorId,
            action: 'cancel',
            entity: 'connection_request',
            entityId: peer.id,
            metadata: {
              clientId: request.clientId,
              via: 'peer_accepted',
              triggeredBy: id,
            },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
          });
        }
      }

      // 5. Alert cho client biet da ket noi.
      await alertRepo.save(
        alertRepo.create({
          id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          clientId: request.clientId,
          counselorId: request.counselorId,
          severity: 'low',
          type: 'connection_accepted',
          title: `${counselorName} đã chấp nhận yêu cầu kết nối`,
          description:
            request.message
              ? `Tin nhắn của bạn: "${request.message}". Bạn có thể liên hệ tham vấn viên qua mục Phiên hoặc Chat.`
              : 'Bạn có thể liên hệ tham vấn viên qua mục Phiên hoặc Chat.',
          triggeredAt: now,
          status: 'pending',
          assignedToId: request.clientId,
        }),
      );

      // 6. Audit accept tren request chinh.
      await audit.record({
        actorId,
        action: 'accept',
        entity: 'connection_request',
        entityId: id,
        metadata: {
          clientId: request.clientId,
          via: 'manual',
          peerCancelledCount: peerPending.length,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      // 7. Phase 4: heuristic slot picker — tạo proposed session.
      //    - Lấy slot tốt nhất theo counselor availability + client constraints.
      //    - Nếu có slot → tạo TherapySession status='proposed', update
      //      connection_request.sessionId, alert counselor để confirm/adjust.
      //    - Nếu counselor full lịch 14 ngày tới → null, FE vẫn thấy accepted
      //      (client kết nối thành công) nhưng phải tự hẹn session sau.
      let proposedSession: {
        sessionId: string;
        startsAt: string;
        durationMin: number;
        matchedProposedAt: boolean;
      } | null = null;
      try {
        const picked = await pickAndCreateProposedSession(dataSource, {
          counselorId: request.counselorId,
          clientId: request.clientId,
          proposedAt: request.proposedAt ?? null,
          notes: `AI-de xuat tu connection request ${id}. Counselor vui long xac nhan hoac dieu chinh truoc khi gui client.`,
          horizonDays: 14,
        });
        if (picked) {
          await requestRepo.update({ id }, { sessionId: picked.sessionId });
          proposedSession = {
            sessionId: picked.sessionId,
            startsAt: picked.startsAt,
            durationMin: picked.durationMin,
            matchedProposedAt:
              request.proposedAt != null &&
              Math.abs(new Date(picked.startsAt).getTime() - new Date(request.proposedAt).getTime()) <
                60 * 60_000,
          };
          // Alert cho counselor xác nhận slot.
          await alertRepo.save(
            alertRepo.create({
              id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              clientId: request.clientId,
              counselorId: request.counselorId,
              severity: 'medium',
              type: 'ai_proposed_session',
              title: 'AI đã đề xuất lịch hẹn — vui lòng xác nhận',
              description: `Buoi hen lan dau da duoc tao (status=proposed) luc ${new Date(
                picked.startsAt,
              ).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}. Vui long xac nhan hoac dieu chinh truoc khi gui client.`,
              triggeredAt: now,
              status: 'pending',
              assignedToId: request.counselorId,
            }),
          );
        }
      } catch (slotErr) {
        // Slot picker fail khong duoc rollback accept — ghi log audit de trace.
        await audit.record({
          actorId,
          action: 'update',
          entity: 'connection_request',
          entityId: id,
          metadata: {
            via: 'heuristic_failed',
            error: slotErr instanceof Error ? slotErr.message : String(slotErr),
          },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
      }

      const updated = await requestRepo.findOne({
        where: { id },
        relations: { counselor: true },
      });
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          counselorName: updated!.counselor?.fullName ?? null,
          status: updated!.status,
          respondedAt: updated!.respondedAt,
          sessionId: updated!.sessionId,
        },
        peerCancelled: peerPending.map((p) => p.id),
        proposedSession,
      });
    }),
  );

  /**
   * POST /api/v1/connection-requests/:id/decline
   * Counselor decline yeu cau (bat buoc nhap ly do).
   *
   * Phase 3 bo sung: Alert cho client (de hien thi trong banner dashboard).
   * Response shape `{ request }` giong accept.
   */
  router.post(
    '/:id/decline',
    requireAuth,
    COUNSELOR_UP,
    clinicalLimiter,
    validate({ params: idParamSchema, body: declineSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as { id: string };
      const actorId = req.user!.id;
      const { declineReason } = req.body as z.infer<typeof declineSchema>;

      const request = await requestRepo.findOne({
        where: { id },
        relations: { counselor: true },
      });
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanRespond(request, actorId, 'decline');
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const now = new Date();
      await requestRepo.update(
        { id },
        { status: 'declined', respondedAt: now, declineReason },
      );

      const counselorName = request.counselor?.fullName ?? req.user!.fullName;

      // Alert cho client biet bi tu choi + ly do.
      await alertRepo.save(
        alertRepo.create({
          id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          clientId: request.clientId,
          counselorId: request.counselorId,
          severity: 'medium',
          type: 'connection_declined',
          title: `${counselorName} đã từ chối yêu cầu kết nối`,
          description: `Lý do: ${declineReason}. Bạn có thể gửi yêu cầu tới tham vấn viên khác.`,
          triggeredAt: now,
          status: 'pending',
          assignedToId: request.clientId,
        }),
      );

      await audit.record({
        actorId,
        action: 'decline',
        entity: 'connection_request',
        entityId: id,
        metadata: {
          clientId: request.clientId,
          hasReason: true,
          reasonLength: declineReason.length,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await requestRepo.findOne({
        where: { id },
        relations: { counselor: true },
      });
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          counselorName: updated!.counselor?.fullName ?? null,
          status: updated!.status,
          respondedAt: updated!.respondedAt,
          declineReason: updated!.declineReason,
        },
      });
    }),
  );

  /**
   * POST /api/v1/connection-requests/:id/cancel
   * Client rut yeu cau truoc khi counselor phan hoi.
   */
  router.post(
    '/:id/cancel',
    requireAuth,
    CLIENT_ONLY,
    clinicalLimiter,
    validate({ params: idParamSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as { id: string };
      const actorId = req.user!.id;

      const request = await requestRepo.findOne({ where: { id } });
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanCancel(request, actorId);
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const now = new Date();
      await requestRepo.update(
        { id },
        { status: 'cancelled', respondedAt: now },
      );

      await audit.record({
        actorId,
        action: 'cancel',
        entity: 'connection_request',
        entityId: id,
        metadata: { counselorId: request.counselorId, by: 'client' },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await requestRepo.findOne({
        where: { id },
        relations: { counselor: true },
      });
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          counselorName: updated!.counselor?.fullName ?? null,
          status: updated!.status,
          respondedAt: updated!.respondedAt,
        },
      });
    }),
  );

  // generalLimiter chi danh cho POST root; mounted o day de khong anh huwong cac
  // GET khac.
  router.use('/', generalLimiter);

  return router;
}

/** Suppress unused warning khi TRIAGE chua dung den. */
void TRIAGE;
