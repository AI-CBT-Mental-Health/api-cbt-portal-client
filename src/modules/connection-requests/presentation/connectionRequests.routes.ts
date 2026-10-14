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
import type { DataSource } from 'typeorm';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { clinicalLimiter, generalLimiter } from '../../../core/http/rateLimit.js';
import { maskFullName } from '../../../core/format/identityMask.js';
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
  assertCanTerminate,
  generateConnectionRequestId,
  type ConnectionStatus,
} from '../domain/connectionRequestService.js';
import { pickAndCreateProposedSession } from '../application/slotPicker.js';
import { runSchedulingOrchestrator, OrchestratorTimeoutError } from '../application/toolOrchestrator.js';
import { RaceService } from '../application/raceService.js';
import { logger } from '../../../core/logger/logger.js';
import { ChatService } from '../../chat/domain/chatService.js';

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

const terminateSchema = z.object({
  reason: z.string().max(500).optional(),
});

const idParamSchema = z.object({
  id: z.string().min(1).max(64),
});

// ─── Q1 D+ Race schemas ────────────────────────────────────────────────────────
const createRaceSchema = z.object({
  top3CounselorIds: z.array(z.string().min(1).max(64)).length(3, 'Can dung 3 counselors'),
  message: z.string().max(1000).nullable().optional(),
  proposedAt: z.coerce.date().nullable().optional(),
});

const supervisorOverrideSchema = z.object({
  action: z.enum(['assign', 'cancel']),
  newCounselorId: z.string().min(1).max(64).optional(),
});

export function createConnectionRequestsRouter(dataSource: DataSource): Router {
  const router = Router();
  const requestRepo = dataSource.getRepository(ConnectionRequest);
  const userRepo = dataSource.getRepository(User);
  const clientProfileRepo = dataSource.getRepository(ClientProfile);
  const alertRepo = dataSource.getRepository(Alert);
  const chatService = new ChatService(dataSource);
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
      // Client xem request cua minh: counselor name phai duoc mask, khong
      // tra email/phone/avatar vi client chi duoc lien lac qua chat noi bo.
      const items = rows.map((r) => ({
        id: r.id,
        counselorId: r.counselorId,
        counselorName: maskFullName(r.counselor?.fullName ?? null),
        status: r.status,
        message: r.message,
        proposedAt: r.proposedAt,
        respondedAt: r.respondedAt,
        declineReason: r.declineReason,
        sessionId: r.sessionId,
        createdAt: r.createdAt,
        terminateReason: r.terminateReason,
        terminatedBy: r.terminatedBy,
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
      // Therapist chi nen thay ten client da mask; supervisor/admin thay full
      // vi ho can de quan ly/triage.
      const viewerRole = req.user!.role;
      const isStaff = viewerRole === 'admin' || viewerRole === 'supervisor';
      const items = rows.map((r) => {
        const base = {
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
          terminateReason: r.terminateReason,
          terminatedBy: r.terminatedBy,
        };
        if (isStaff) return base;
        // Therapist xem inbox: chi thay ten mask + khong co email.
        return {
          ...base,
          clientName: maskFullName(r.client?.fullName ?? null),
          clientEmail: null,
        };
      });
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

      // Q1 D+ race: neu request thuoc race group, dung RaceService de
      // winner accept + 2 losers cancel atomic.
      if (request.raceGroupId) {
        const { winner, losers } = await raceService.acceptRaceWinner({
          requestId: id,
          counselorId: actorId,
        });

        // Phase 7.2: tao chat thread ngay khi race winner accept (chat unlock).
        let raceChatThread: Awaited<ReturnType<ChatService['getOrCreateThread']>> | null = null;
        try {
          raceChatThread = await chatService.getOrCreateThread(winner.clientId, winner.counselorId);
        } catch (err) {
          logger.warn({ err, clientId: winner.clientId, counselorId: winner.counselorId }, 'Race accept: getOrCreateThread failed');
        }

        // Tra response cho FE (Phase 5B LLM scheduling se chen sau)
        return res.json({
          request: {
            id: winner.id,
            status: winner.status,
            respondedAt: winner.respondedAt,
            sessionId: winner.sessionId,
          },
          race: {
            raceGroupId: request.raceGroupId,
            losers: losers.map((l) => ({ id: l.id, counselorId: l.counselorId })),
          },
          chatThreadId: raceChatThread?.id ?? null,
        });
      }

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

      // 2b. Tao chat thread ngay — client co the chat voi counselor khong
      //     can book session. Thread se la single source of truth cho chat.
      let chatThread: Awaited<ReturnType<ChatService['getOrCreateThread']>> | null = null;
      try {
        chatThread = await chatService.getOrCreateThread(request.clientId, request.counselorId);
      } catch (err) {
        // Non-fatal: thread creation failure khong block accept flow.
        // Log va tiep tuc.
        logger.warn({ err, clientId: request.clientId, counselorId: request.counselorId }, 'Accept: getOrCreateThread failed');
      }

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
      //    Phase 7.2 (chat unlock): chat khong con can book session — client
      //    co the mo chat ngay khi counselor accept. Thread da duoc tao o
      //    step 2b; alert chi can chi dan FE mo /client/chat/<threadId>.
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
              ? `Tin nhắn của bạn: "${request.message}". Bạn có thể chat ngay với tham vấn viên — không cần đợi lịch hẹn.`
              : 'Bạn có thể chat ngay với tham vấn viên — không cần đợi lịch hẹn.',
          triggeredAt: now,
          status: 'pending',
          assignedToId: request.clientId,
        }),
      );

      // 6. (deferred) Audit accept — ghi SAU khi slot picker chay de biet
      //    `via` chinh xac:
      //      - 'heuristic'  : slot picker thanh cong, tao session.
      //      - 'manual_no_session' : slot picker thanh cong nhung khong co slot
      //        trong horizon (counselor full lich), van accept binh thuong.
      //      - 'heuristic_failed'  : slot picker throw, audit rieng o catch.
      //
      //    (Phase 5B se them 'llm_tool_calling' / 'llm_fallback_heuristic').

      // 7. Phase 5B: scheduleWithLlm — orchestrator (LLM) + heuristic fallback.
      //
      // Luồng:
      //  1. Gọi LLM orchestrator (3 tools, function-calling loop).
      //  2. Nếu LLM thành công → tạo session, alert counselor.
      //  3. Nếu LLM fail (timeout, budget) → fallback heuristic.
      //  4. Nếu counselor full lịch → null, accept vẫn thành công.
      const scheduling = await (async (): Promise<{
        via: 'llm' | 'heuristic' | 'llm_fallback_heuristic' | 'none';
        llmRounds: number;
        llmToolsCalled: string[];
        llmCostVnd: number;
        error: string | null;
        rationale: string | null;
        session: {
          sessionId: string;
          startsAt: string;
          durationMin: number;
          matchedProposedAt: boolean;
        } | null;
      }> => {
        try {
          const scheduled = await scheduleWithLlm(dataSource, {
            counselorId: request.counselorId,
            counselorName,
            clientId: request.clientId,
            clientName: req.user!.fullName, // tên người gọi accept (counselor), dùng làm fallback
            proposedAt: request.proposedAt ?? null,
            horizonDays: 14,
            notes: `AI-de xuat tu connection request ${id}. Counselor vui long xac nhan hoac dieu chinh truoc khi gui client.`,
          });
          let session: typeof proposedSession = null;
          if (scheduled.session) {
            await requestRepo.update(
              { id },
              { sessionId: scheduled.session.sessionId },
            );
            session = {
              sessionId: scheduled.session.sessionId,
              startsAt: scheduled.session.startsAt,
              durationMin: scheduled.session.durationMin,
              matchedProposedAt:
                request.proposedAt != null &&
                Math.abs(
                  new Date(scheduled.session.startsAt).getTime() -
                    new Date(request.proposedAt).getTime(),
                ) < 60 * 60_000,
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
                  scheduled.session.startsAt,
                ).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}. Vui long xac nhan hoac dieu chinh truoc khi gui client.${scheduled.rationale ? `\nLy do: ${scheduled.rationale}` : ''}`,
                triggeredAt: now,
                status: 'pending',
                assignedToId: request.counselorId,
              }),
            );
          }
          return {
            via: scheduled.via,
            llmRounds: scheduled.llmRounds,
            llmToolsCalled: scheduled.llmToolsCalled,
            llmCostVnd: scheduled.llmCostVnd,
            error: scheduled.llmError,
            rationale: scheduled.rationale,
            session,
          };
        } catch (slotErr) {
          // Cả LLM và heuristic đều fail (rất hiếm) — ghi log audit de trace.
          const errMsg = slotErr instanceof Error ? slotErr.message : String(slotErr);
          await audit.record({
            actorId,
            action: 'update',
            entity: 'connection_request',
            entityId: id,
            metadata: {
              via: 'scheduling_failed',
              error: errMsg,
            },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
          });
          return {
            via: 'none' as const,
            llmRounds: 0,
            llmToolsCalled: [],
            llmCostVnd: 0,
            error: errMsg,
            rationale: null,
            session: null,
          };
        }
      })();
      const schedulingVia = scheduling.via;
      const llmRounds = scheduling.llmRounds;
      const llmToolsCalled = scheduling.llmToolsCalled;
      const llmCostVnd = scheduling.llmCostVnd;
      const schedulingError = scheduling.error;
      const rationale = scheduling.rationale;
      const proposedSession = scheduling.session;

      // 8. Audit accept tren request chinh — ghi SAU slot picker de biet `via`
      //    chinh xac. Phase 5B: ghi them llmRounds/llmToolsCalled/llmCostVnd.
      await audit.record({
        actorId,
        action: 'accept',
        entity: 'connection_request',
        entityId: id,
        metadata: {
          clientId: request.clientId,
          via: schedulingVia,
          peerCancelledCount: peerPending.length,
          sessionCreated: proposedSession != null,
          sessionId: proposedSession?.sessionId ?? null,
          llmRounds,
          llmToolsCalled: llmToolsCalled.length > 0 ? llmToolsCalled : undefined,
          llmCostVnd: llmCostVnd > 0 ? Math.round(llmCostVnd) : undefined,
          rationale: rationale ?? undefined,
          schedulingError: schedulingError ?? undefined,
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
          sessionId: updated!.sessionId,
          terminateReason: updated!.terminateReason,
          terminatedBy: updated!.terminatedBy,
        },
        peerCancelled: peerPending.map((p) => p.id),
        proposedSession,
        // Phase 7.2: tra threadId de FE mo chat ngay (chat unlock — khong
        // can book session). Null neu thread creation failed (non-fatal).
        chatThreadId: chatThread?.id ?? null,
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
          terminateReason: updated!.terminateReason,
          terminatedBy: updated!.terminatedBy,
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
          terminateReason: updated!.terminateReason,
          terminatedBy: updated!.terminatedBy,
        },
      });
    }),
  );

  /**
   * POST /api/v1/connection-requests/:id/terminate
   * Client hoac therapist (counselor) chu dong NGAT ket noi sau khi da accept.
   *
   * Use case: trong thoi gian dieu tri khong hieu qua / khong phu hop, client
   * muon doi counselor (gui request moi toi TVV khac). Hoac nguoc lai, counselor
   * can chuyen case.
   *
   * Quy tac (xem `assertCanTerminate`):
   *  - Status phai = 'accepted' moi terminate duoc.
   *  - Client chi terminate request cua chinh minh.
   *  - Therapist chi terminate request den counselor do.
   *  - Terminate set request.status = 'terminated' + clear
   *    `client_profiles.assigned_counselor_id` (single source of truth).
   *  - Terminate KHONG cancel request pending khac (client duoc phep gui request
   *    moi ngay lap tuc).
   *
   * Body: { reason?: string } — optional, max 500 ky tu.
   */
  router.post(
    '/:id/terminate',
    requireAuth,
    roleGuard('client', 'therapist'),
    clinicalLimiter,
    validate({ params: idParamSchema, body: terminateSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as { id: string };
      const actorId = req.user!.id;
      const actorRole = req.user!.role as 'client' | 'therapist';
      const reason = (req.body as { reason?: string })?.reason ?? null;

      const request = await requestRepo.findOne({
        where: { id },
        relations: { counselor: true },
      });
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanTerminate(request, actorId, actorRole);
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const now = new Date();
      const terminatedBy: 'client' | 'therapist' = actorRole;

      // 1. Request -> terminated (giu sessionId de audit, neu co).
      await requestRepo.update(
        { id },
        {
          status: 'terminated',
          respondedAt: now,
          terminateReason: reason,
          terminatedBy,
        },
      );

      // 2. Clear ClientProfile.assigned_counselor_id (single source of truth).
      //    CHI clear neu assigned_counselor_id == counselorId (tranh race voi
      //    supervisor reassign).
      const updatedProfile = await clientProfileRepo
        .createQueryBuilder()
        .update(ClientProfile)
        .set({ assignedCounselorId: null })
        .where('user_id = :uid', { uid: request.clientId })
        .andWhere('assigned_counselor_id = :cid', { cid: request.counselorId })
        .execute();

      // 3. Audit. Action='terminate' de phan biet voi cancel.
      await audit.record({
        actorId,
        action: 'terminate',
        entity: 'connection_request',
        entityId: id,
        metadata: {
          clientId: request.clientId,
          counselorId: request.counselorId,
          by: terminatedBy,
          reason: reason ?? null,
          profileCleared: updatedProfile.affected ?? 0,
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
          terminateReason: updated!.terminateReason,
          terminatedBy: updated!.terminatedBy,
        },
        assignedCounselorCleared: (updatedProfile.affected ?? 0) > 0,
      });
    }),
  );

  // generalLimiter chi danh cho POST root; mounted o day de khong anh huwong cac
  // GET khac.
  router.use('/', generalLimiter);

  // ─── Q1 D+ Race Group Endpoints ──────────────────────────────────────────────
  const raceService = new RaceService(dataSource);

  /**
   * POST /api/v1/connection-requests/race
   * Client tao race group: 3 requests toi top-3 counselors.
   * Body: { top3CounselorIds: string[3], message?, proposedAt? }
   */
  router.post(
    '/race',
    requireAuth,
    CLIENT_ONLY,
    validate({ body: createRaceSchema }),
    asyncHandler(async (req, res) => {
      const clientId = req.user!.id;
      const body = req.body as z.infer<typeof createRaceSchema>;

      const result = await raceService.createRace({
        clientId,
        top3CounselorIds: body.top3CounselorIds,
        message: body.message ?? null,
        proposedAt: body.proposedAt ?? null,
      });

      res.status(201).json({
        raceGroupId: result.raceGroupId,
        expiresAt: result.expiresAt,
        requests: result.requests.map((r) => ({
          id: r.id,
          counselorId: r.counselorId,
          racePosition: r.racePosition,
          status: r.status,
        })),
      });
    }),
  );

  /**
   * GET /api/v1/connection-requests/race/:raceGroupId
   * Xem race state (status, expiresAt, 3 requests).
   */
  router.get(
    '/race/:raceGroupId',
    requireAuth,
    asyncHandler(async (req, res) => {
      const { raceGroupId } = req.params as { raceGroupId: string };
      const race = await raceService.getRace(raceGroupId);
      if (!race) {
        throw new AppError(ERROR_CODES.NOT_FOUND, 'Race không tồn tại');
      }

      // Auth: chi member xem (client cua race, hoac counselor trong race, hoac supervisor)
      const userId = req.user!.id;
      const userRole = req.user!.role;
      const isClient = race.clientId === userId;
      const isCounselorInRace = race.requests.some((r) => r.counselorId === userId);
      const isSupervisor = userRole === 'supervisor' || userRole === 'admin';
      if (!isClient && !isCounselorInRace && !isSupervisor) {
        throw new AppError(ERROR_CODES.FORBIDDEN, 'Bạn không liên quan tới race này');
      }

      res.json({
        raceGroupId: race.raceGroupId,
        clientId: race.clientId,
        expiresAt: race.expiresAt,
        requests: race.requests.map((r) => ({
          id: r.id,
          counselorId: r.counselorId,
          racePosition: r.racePosition,
          status: r.status,
          respondedAt: r.respondedAt,
        })),
      });
    }),
  );

  /**
   * POST /api/v1/connection-requests/race/:raceGroupId/supervisor-override
   * Supervisor xử lý race timeout: assign counselor khác hoặc cancel.
   * Body: { action: 'assign' | 'cancel', newCounselorId? }
   */
  router.post(
    '/race/:raceGroupId/supervisor-override',
    requireAuth,
    TRIAGE,
    validate({ body: supervisorOverrideSchema }),
    asyncHandler(async (req, res) => {
      const supervisorId = req.user!.id;
      const { raceGroupId } = req.params as { raceGroupId: string };
      const body = req.body as z.infer<typeof supervisorOverrideSchema>;

      const result = await raceService.supervisorOverride({
        raceGroupId,
        supervisorId,
        action: body.action,
        newCounselorId: body.newCounselorId,
      });

      res.json(result);
    }),
  );

  return router;
}

/** Suppress unused warning khi TRIAGE chua dung den. */
void TRIAGE;

// ─── Phase 5B: scheduleWithLlm (orchestrator + heuristic fallback) ──

export interface ScheduleWithLlmInput {
  counselorId: string;
  counselorName: string;
  clientId: string;
  clientName: string;
  proposedAt?: Date | null;
  horizonDays?: number;
  notes?: string;
}

export interface ScheduleWithLlmResult {
  /** Source: 'llm' | 'heuristic' | 'llm_fallback_heuristic' | 'none'. */
  via: 'llm' | 'heuristic' | 'llm_fallback_heuristic' | 'none';
  /** Session đã tạo (null nếu không tạo được). */
  session: {
    sessionId: string;
    counselorId: string;
    clientId: string;
    startsAt: string;
    durationMin: number;
  } | null;
  /** Rationale từ LLM (null nếu dùng heuristic). */
  rationale: string | null;
  /** LLM cost. */
  llmCostVnd: number;
  llmRounds: number;
  llmToolsCalled: string[];
  /** Error message nếu LLM fail (cho audit). */
  llmError: string | null;
}

/**
 * Phase 5B — Always LLM, heuristic fallback.
 *
 * Flow:
 *  1. Try LLM orchestrator (call Vilao với 3 tools + loop).
 *  2. Nếu LLM thành công (session created) → return `via: 'llm'`.
 *  3. Nếu LLM fail (timeout, budget, exception) → fallback heuristic.
 *     - Heuristic thành công → return `via: 'llm_fallback_heuristic'`.
 *     - Heuristic cũng fail → return `via: 'heuristic'`, session=null.
 *  4. Nếu LLM không fail nhưng return session=null (counselor full lịch) →
 *     return `via: 'llm'`, session=null. Không fallback (đó là kết quả LLM).
 */
export async function scheduleWithLlm(
  dataSource: DataSource,
  input: ScheduleWithLlmInput,
): Promise<ScheduleWithLlmResult> {
  // 1. Try LLM.
  let llmResult: Awaited<ReturnType<typeof runSchedulingOrchestrator>> | null = null;
  let llmError: string | null = null;
  try {
    llmResult = await runSchedulingOrchestrator(dataSource, {
      counselorId: input.counselorId,
      counselorName: input.counselorName,
      clientId: input.clientId,
      clientName: input.clientName,
      proposedAt: input.proposedAt ?? null,
      horizonDays: input.horizonDays ?? 14,
    });
  } catch (e) {
    if (e instanceof OrchestratorTimeoutError) {
      llmError = `LLM orchestrator timeout: ${e.message}`;
    } else {
      llmError = e instanceof Error ? e.message : String(e);
    }
    logger.warn({ err: llmError, counselorId: input.counselorId }, 'LLM scheduling failed');
  }

  if (llmResult) {
    if (llmResult.session) {
      return {
        via: 'llm',
        session: llmResult.session,
        rationale: llmResult.rationale,
        llmCostVnd: llmResult.costVnd,
        llmRounds: llmResult.rounds,
        llmToolsCalled: llmResult.toolsCalled,
        llmError: null,
      };
    }
    // LLM thành công nhưng counselor full lịch → return nguyên trạng.
    return {
      via: 'llm',
      session: null,
      rationale: llmResult.rationale,
      llmCostVnd: llmResult.costVnd,
      llmRounds: llmResult.rounds,
      llmToolsCalled: llmResult.toolsCalled,
      llmError: null,
    };
  }

  // 2. LLM fail → fallback heuristic.
  try {
    const picked = await pickAndCreateProposedSession(dataSource, {
      counselorId: input.counselorId,
      clientId: input.clientId,
      proposedAt: input.proposedAt ?? null,
      notes: input.notes,
      horizonDays: input.horizonDays ?? 14,
    });
    if (picked) {
      return {
        via: 'llm_fallback_heuristic',
        session: {
          sessionId: picked.sessionId,
          counselorId: picked.counselorId,
          clientId: picked.clientId,
          startsAt: picked.startsAt,
          durationMin: picked.durationMin,
        },
        rationale: null,
        llmCostVnd: 0,
        llmRounds: 0,
        llmToolsCalled: [],
        llmError,
      };
    }
    // Heuristic trả null → counselor full lịch.
    return {
      via: 'heuristic',
      session: null,
      rationale: null,
      llmCostVnd: 0,
      llmRounds: 0,
      llmToolsCalled: [],
      llmError,
    };
  } catch (e2) {
    const heuristicError = e2 instanceof Error ? e2.message : String(e2);
    logger.error(
      { err: heuristicError, llmError },
      'Both LLM and heuristic scheduling failed',
    );
    return {
      via: 'none',
      session: null,
      rationale: null,
      llmCostVnd: 0,
      llmRounds: 0,
      llmToolsCalled: [],
      llmError: `${llmError ?? '?'} | heuristic: ${heuristicError}`,
    };
  }
}
