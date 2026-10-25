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
import { and, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import { rowsAffected } from '../../../database/drizzle/mssqlResult.js';
import {
  alerts,
  clientIntakes,
  clientProfiles,
  connectionRequests,
  users,
} from '../../../database/drizzle/schema.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import {
  cursorCondition,
  datetimeSortKey,
  decodeCursor,
  encodeCursor,
} from '../../../core/http/cursor.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { clinicalLimiter, generalLimiter } from '../../../core/http/rateLimit.js';
import { maskFullName } from '../../../core/format/identityMask.js';
import { AuditService } from '../../audit/application/AuditService.js';
import {
  assertCanCancel,
  assertCanClientAcceptSuggestion,
  assertCanClientRejectSuggestion,
  assertCanCreateRequest,
  assertCanRespond,
  assertCanSupervisorReview,
  assertCanTerminate,
  assertCounselorCannotSelfAccept,
  generateConnectionRequestId,
  type ConnectionOrigin,
  type ConnectionStatus,
} from '../domain/connectionRequestService.js';
import { pickAndCreateProposedSession } from '../application/slotPicker.js';
import { runSchedulingOrchestrator, OrchestratorTimeoutError } from '../application/toolOrchestrator.js';
import { RaceService } from '../application/raceService.js';
import { logger } from '../../../core/logger/logger.js';
import { ChatService } from '../../chat/domain/chatService.js';
import { cacheInvalidate } from '../../../core/cache/index.js';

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

/**
 * Phase D — Supervisor duyet yeu cau.
 *
 * `note` la ghi chu review (ly do / nhan xet) — luu vao `review_note`.
 */
const supervisorApproveSchema = z.object({
  note: z.string().max(1000).optional(),
});

/**
 * Phase D — Supervisor tu choi yeu cau, tuy chon dinh nghia.
 *
 * Khong co `suggestedCounselorId` → status `declined`.
 * Co `suggestedCounselorId` → tao request moi `origin='supervisor'`,
 * `status='awaiting_client'`, cho client xac nhan.
 */
const supervisorRejectSchema = z.object({
  reason: z.string().min(1, 'Vui long nhap ly do').max(1000),
  suggestedCounselorId: z.string().min(1).max(64).optional(),
});

const idParamSchema = z.object({
  id: z.string().min(1).max(64),
});

/**
 * Scope của cursor `GET /connection-requests/inbox` và `/review`.
 *
 * Cả 2 endpoint sort theo `created_at` DESC nên dùng chung scope — nhưng
 * cursor vẫn phải khớp `scope` để không dùng nhầm cursor của endpoint khác.
 */
const CONNECTION_REQUEST_CURSOR_SCOPE = 'connection-requests';

/**
 * Query của `GET /connection-requests/inbox` — cursor pagination (keyset).
 *
 * Cursor hỏng → `decodeCursor` trả `null` → coi như lấy trang đầu, không
 * ném lỗi 400.
 *
 * `status` lọc ở server: sau khi phân trang, FE không thể lọc client-side
 * (một trang 50 yêu cầu có thể không chứa request `pending` nào, dù vẫn còn
 * hàng chục request pending ở trang sau → tab hiển thị rỗng sai).
 *
 * Giá trị `'history'` là nhóm: mọi trạng thái **trừ** `pending` (tab "Lịch
 * sử" của hộp thư bác sĩ).
 */
const listQuery = z.object({
  status: z
    .enum([
      'pending',
      'history',
      'approved',
      'awaiting_client',
      'accepted',
      'declined',
      'cancelled',
      'terminated',
    ])
    .optional(),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Query của `GET /connection-requests/review` — cursor pagination + lọc
 * trạng thái. `status='all'` xem cả yêu cầu đã xử lý.
 */
const reviewQuery = z.object({
  status: z.enum(['pending', 'all', 'approved', 'declined', 'awaiting_client', 'accepted', 'cancelled', 'terminated']).default('pending'),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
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

export function createConnectionRequestsRouter(db: Db): Router {
  const router = Router();
  const chatService = new ChatService(db);
  const audit = new AuditService(db);
  const raceService = new RaceService(db);

  /** Tìm 1 connection request theo id. */
  const findRequest = async (id: string) => {
    const rows = await db
      .select()
      .top(1)
      .from(connectionRequests)
      .where(and(eq(connectionRequests.id, id), isNull(connectionRequests.deletedAt)));
    const row = rows[0];
    if (!row) return null;
    // `status` trong DB là nvarchar; ép sang union `ConnectionStatus` để
    // khớp contract của domain service. Tương tự `origin`.
    return {
      ...row,
      status: row.status as ConnectionStatus,
      origin: (row.origin ?? 'client') as ConnectionOrigin,
    };
  };

  /** Tên counselor (nếu còn). */
  const findUserFullName = async (userId: string): Promise<string | null> => {
    const rows = await db
      .select({ fullName: users.fullName })
      .top(1)
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)));
    return rows[0]?.fullName ?? null;
  };

  /**
   * Xoá cache ranking của client khi trạng thái yêu cầu kết nối đổi.
   *
   * Vì sao cần: `GET /counselors/match/ranked` cache kết quả 5 phút và
   * loại các counselor mà client đã `declined`. Nếu không invalidate, sau khi
   * một request chuyển sang `declined`, client vẫn thấy counselor đó trong
   * danh sách gợi ý tới hết TTL — vi phạm §6.2 (không gợi ý lại người đã
   * từ chối).
   *
   * Key cache có dạng `counselors:match:<clientId>:<hash>` → invalidate theo
   * prefix `counselors:match:<clientId>:` cho đúng client, không đụng cache
   * của client khác.
   */
  const invalidateMatchCache = async (clientId: string): Promise<void> => {
    if (!clientId) return;
    try {
      await cacheInvalidate(`counselors:match:${clientId}:*`);
    } catch (err) {
      // Cache lỗi không được làm hỏng luồng nghiệp vụ — TTL 5 phút tự chữa
      // lành nếu invalidate fail.
      logger.warn(
        { err: (err as Error).message, clientId },
        'invalidateMatchCache failed',
      );
    }
  };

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
      const counselorRows = await db
        .select({ id: users.id, role: users.role })
        .top(1)
        .from(users)
        .where(and(eq(users.id, body.counselorId), isNull(users.deletedAt)));
      const counselor = counselorRows[0];
      if (!counselor || counselor.role !== 'therapist') {
        throw AppError.notFound('counselor');
      }

      // Client pending count.
      const pendingRows = await db
        .select({ n: count() })
        .from(connectionRequests)
        .where(
          and(
            eq(connectionRequests.clientId, clientId),
            eq(connectionRequests.status, 'pending'),
            isNull(connectionRequests.deletedAt),
          ),
        );
      const currentPendingCount = Number(pendingRows[0]?.n ?? 0);

      // Client profile (de lay currentAssignedCounselorId optional).
      const profileRows = await db
        .select({ assignedCounselorId: clientProfiles.assignedCounselorId })
        .top(1)
        .from(clientProfiles)
        .where(and(eq(clientProfiles.userId, clientId), isNull(clientProfiles.deletedAt)));
      const profile = profileRows[0];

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
      const now = new Date().toISOString();
      await db.insert(connectionRequests).values({
        id,
        clientId,
        counselorId: body.counselorId,
        status: 'pending',
        message: body.message ?? null,
        proposedAt: body.proposedAt ? body.proposedAt.toISOString() : null,
        respondedAt: null,
        declineReason: null,
        sessionId: null,
        raceGroupId: null,
        raceExpiresAt: null,
        racePosition: null,
        createdAt: now,
        updatedAt: now,
      });

      // Alert cho counselor biet co yeu cau moi.
      await db.insert(alerts).values({
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId,
        counselorId: body.counselorId,
        severity: 'medium',
        type: 'connection_request',
        title: `${req.user!.fullName} muon ket noi`,
        description: body.message ?? null,
        triggeredAt: now,
        status: 'pending',
        assignedTo: body.counselorId,
        createdAt: now,
        updatedAt: now,
      });

      await audit.record({
        actorId: clientId,
        action: 'create',
        entity: 'connection_request',
        entityId: id,
        metadata: { counselorId: body.counselorId, hasMessage: !!body.message },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const saved = await findRequest(id);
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
      const rows = await db
        .select({
          request: connectionRequests,
          counselorName: users.fullName,
        })
        .from(connectionRequests)
        .innerJoin(users, eq(users.id, connectionRequests.counselorId))
        .where(
          and(
            eq(connectionRequests.clientId, req.user!.id),
            isNull(connectionRequests.deletedAt),
          ),
        )
        .orderBy(desc(connectionRequests.createdAt));

      // Map ra shape gon cho FE.
      // Client xem request cua minh: counselor name phai duoc mask, khong
      // tra email/phone/avatar vi client chi duoc lien lac qua chat noi bo.
      const items = rows.map((row) => ({
        id: row.request.id,
        counselorId: row.request.counselorId,
        counselorName: maskFullName(row.counselorName ?? null),
        status: row.request.status,
        origin: row.request.origin ?? 'client',
        message: row.request.message ?? null,
        proposedAt: row.request.proposedAt ?? null,
        respondedAt: row.request.respondedAt ?? null,
        declineReason: row.request.declineReason ?? null,
        reviewNote: row.request.reviewNote ?? null,
        reviewedAt: row.request.reviewedAt ?? null,
        sessionId: row.request.sessionId ?? null,
        createdAt: row.request.createdAt,
        terminateReason: row.request.terminateReason ?? null,
        terminatedBy: row.request.terminatedBy ?? null,
      }));
      res.json({ requests: items });
    }),
  );

  /**
   * GET /api/v1/connection-requests/inbox
   * Counselor: cac yeu cau den cho minh. Supervisor/admin: tat ca.
   *
   * Cursor pagination (keyset) — sort `created_at` DESC + tie-breaker `id`.
   */
  router.get(
    '/inbox',
    requireAuth,
    COUNSELOR_UP,
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const role = req.user!.role;
      const q = (req as unknown as { validatedQuery: z.infer<typeof listQuery> })
        .validatedQuery;

      const conditions = [isNull(connectionRequests.deletedAt)];
      if (role === 'therapist') {
        conditions.push(eq(connectionRequests.counselorId, req.user!.id));
      }
      if (q.status === 'history') {
        // Tab "Lịch sử" — mọi trạng thái trừ `pending`.
        conditions.push(sql`${connectionRequests.status} <> 'pending'`);
      } else if (q.status) {
        conditions.push(eq(connectionRequests.status, q.status));
      }

      const cursorFilter = cursorCondition(
        connectionRequests.createdAt,
        'desc',
        connectionRequests.id,
        decodeCursor(q.cursor, CONNECTION_REQUEST_CURSOR_SCOPE),
      );
      if (cursorFilter) conditions.push(cursorFilter);

      const rows = await db
        .select({
          request: connectionRequests,
          clientName: users.fullName,
          clientEmail: users.email,
          // Sort key dạng text thô — cursor mang chuỗi này để so sánh
          // chính xác tới 100ns (xem `core/http/cursor.ts`).
          sortKey: datetimeSortKey(connectionRequests.createdAt),
        })
        // `limit + 1` → dong thua biet ngay con trang sau hay khong.
        .top(q.limit + 1)
        .from(connectionRequests)
        .innerJoin(users, eq(users.id, connectionRequests.clientId))
        .where(and(...conditions))
        .orderBy(desc(connectionRequests.createdAt), desc(connectionRequests.id));

      const hasMore = rows.length > q.limit;
      const pageRows = hasMore ? rows.slice(0, q.limit) : rows;

      // Therapist chi nen thay ten client da mask; supervisor/admin thay full
      // vi ho can de quan ly/triage.
      const viewerRole = req.user!.role;
      const isStaff = viewerRole === 'admin' || viewerRole === 'supervisor';
      const items = pageRows.map((row) => {
        const base = {
          id: row.request.id,
          clientId: row.request.clientId,
          clientName: row.clientName ?? null,
          clientEmail: row.clientEmail ?? null,
          status: row.request.status,
          origin: row.request.origin ?? 'client',
          message: row.request.message ?? null,
          proposedAt: row.request.proposedAt ?? null,
          respondedAt: row.request.respondedAt ?? null,
          declineReason: row.request.declineReason ?? null,
          reviewNote: row.request.reviewNote ?? null,
          reviewedAt: row.request.reviewedAt ?? null,
          reviewedBy: row.request.reviewedBy ?? null,
          sessionId: row.request.sessionId ?? null,
          createdAt: row.request.createdAt,
          terminateReason: row.request.terminateReason ?? null,
          terminatedBy: row.request.terminatedBy ?? null,
        };
        if (isStaff) return base;
        // Therapist xem inbox: chi thay ten mask + khong co email.
        return {
          ...base,
          clientName: maskFullName(row.clientName ?? null),
          clientEmail: null,
        };
      });

      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeCursor({
              value: last.sortKey,
              id: last.request.id,
              kind: 'datetime',
              scope: CONNECTION_REQUEST_CURSOR_SCOPE,
            })
          : null;

      res.json({ requests: items, nextCursor });
    }),
  );

  /**
   * GET /api/v1/connection-requests/review
   * Danh sach yeu cau cho supervisor duyet (Phase D).
   *
   * Mac dinh chi tra yeu cau `status='pending'` — dung la hang duyet.
   * Query `?status=all` de xem ca yeu cau da xu ly (approved / declined /
   * awaiting_client) — supervisor can hoi "cai nay ai xu ly roi".
   *
   * Moi yeu cau kem tom tat intake (PHQ-9 / GAD-7 / muc do / muc tieu) tu
   * `client_intakes` — supervisor phai duyet tren co so khoa hoc, khong phai
   * tren ten bai sic.
   */
  router.get(
    '/review',
    requireAuth,
    TRIAGE,
    validate({ query: reviewQuery }),
    asyncHandler(async (req, res) => {
      const q = (req as unknown as { validatedQuery: z.infer<typeof reviewQuery> })
        .validatedQuery;
      const statusFilter = q.status;
      const conditions = [isNull(connectionRequests.deletedAt)];
      if (statusFilter !== 'all') {
        conditions.push(eq(connectionRequests.status, statusFilter));
      }

      const cursorFilter = cursorCondition(
        connectionRequests.createdAt,
        'desc',
        connectionRequests.id,
        decodeCursor(q.cursor, CONNECTION_REQUEST_CURSOR_SCOPE),
      );
      if (cursorFilter) conditions.push(cursorFilter);

      const rows = await db
        .select({
          request: connectionRequests,
          clientName: users.fullName,
          clientEmail: users.email,
          // Sort key dạng text thô — cursor mang chuỗi này để so sánh
          // chính xác tới 100ns (xem `core/http/cursor.ts`).
          sortKey: datetimeSortKey(connectionRequests.createdAt),
        })
        // `limit + 1` → dong thua biet ngay con trang sau hay khong.
        .top(q.limit + 1)
        .from(connectionRequests)
        .innerJoin(users, eq(users.id, connectionRequests.clientId))
        .where(and(...conditions))
        .orderBy(desc(connectionRequests.createdAt), desc(connectionRequests.id));

      const hasMore = rows.length > q.limit;
      const pageRows = hasMore ? rows.slice(0, q.limit) : rows;

      // Lay intake cho cac client trong danh sach — 1 query, khong N+1.
      // Chỉ lấy client của `pageRows` (dòng thừa đã cắt khỏi response).
      const clientIds = [...new Set(pageRows.map((r) => r.request.clientId))];
      const intakeRows =
        clientIds.length > 0
          ? await db
              .select()
              .from(clientIntakes)
              .where(
                and(
                  inArray(clientIntakes.clientId, clientIds),
                  isNull(clientIntakes.deletedAt),
                ),
              )
          : [];
      const intakeByClient = new Map(
        intakeRows.map((i) => [i.clientId, i] as const),
      );

      // Counselor name cho context (supervisor duyet ai).
      const counselorIds = [...new Set(pageRows.map((r) => r.request.counselorId))];
      const counselorRows =
        counselorIds.length > 0
          ? await db
              .select({ id: users.id, fullName: users.fullName })
              .from(users)
              .where(inArray(users.id, counselorIds))
          : [];
      const counselorById = new Map(
        counselorRows.map((c) => [c.id, c.fullName] as const),
      );

      const items = pageRows.map((row) => {
        const intake = intakeByClient.get(row.request.clientId);
        return {
          id: row.request.id,
          clientId: row.request.clientId,
          clientName: row.clientName ?? null,
          clientEmail: row.clientEmail ?? null,
          counselorId: row.request.counselorId,
          counselorName: counselorById.get(row.request.counselorId) ?? null,
          status: row.request.status,
          origin: row.request.origin ?? 'client',
          message: row.request.message ?? null,
          proposedAt: row.request.proposedAt ?? null,
          respondedAt: row.request.respondedAt ?? null,
          declineReason: row.request.declineReason ?? null,
          reviewNote: row.request.reviewNote ?? null,
          reviewedAt: row.request.reviewedAt ?? null,
          reviewedBy: row.request.reviewedBy ?? null,
          createdAt: row.request.createdAt,
          intake: intake
            ? {
                phq9Score: intake.phq9Score,
                phq9Severity: intake.phq9Severity,
                phq9Crisis: Boolean(intake.phq9Crisis),
                gad7Score: intake.gad7Score ?? null,
                broadGoal: intake.broadGoal ?? null,
                operationalGoals: intake.operationalGoals ?? null,
                suitability: intake.suitability ?? null,
                ageGroup: intake.ageGroup ?? null,
                completedAt: intake.completedAt ?? null,
              }
            : null,
        };
      });

      const last = pageRows[pageRows.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeCursor({
              value: last.sortKey,
              id: last.request.id,
              kind: 'datetime',
              scope: CONNECTION_REQUEST_CURSOR_SCOPE,
            })
          : null;

      res.json({ requests: items, nextCursor });
    }),
  );

  /**
   * POST /api/v1/connection-requests/:id/supervisor-approve
   * Supervisor duyet yeu cau — gan thang bai toan cho bai sic da duoc chon.
   *
   * ## Luu y ve state machine
   *
   * Plan mo ta `pending -> approved -> accepted`. implementation nay gop
   * `approved` + `accepted` lai mot buoc: khi supervisor duyet, client da duoc
   * gan bai sic ngay (`client_profiles.assigned_counselor_id`) va chat thread
   * duoc tao — dung nhu y "ngay set assigned_counselor_id va tao chat thread"
   * trong plan.
   *
   * Ly do gop: client KHONG can "xac nhan" lai mot bai sic supervisor vua duyet
   * — neu bat buoc, client co the chon bo qua va he thong rơi vao trang thai
   * `approved` ma khong ai duoc gan. Thay vao do, client duoc sua doi yeu cau
   * (gui yeu cau moi) neu khong phu hop.
   *
   * Cac buoc phu (cancel peer pending, tao chat thread, alert, audit) reuse
   * logic cua accept cu — tach ra helper de khong nhan doi.
   */
  router.post(
    '/:id/supervisor-approve',
    requireAuth,
    TRIAGE,
    clinicalLimiter,
    validate({ params: idParamSchema, body: supervisorApproveSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as { id: string };
      const actor = req.user!;
      const { note } = req.body as z.infer<typeof supervisorApproveSchema>;

      const request = await findRequest(id);
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanSupervisorReview(request, {
        id: actor.id,
        role: actor.role,
      });
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const nowIso = new Date().toISOString();

      // 1. Request -> approved, ghi nguoi duyet.
      await db
        .update(connectionRequests)
        .set({
          status: 'approved',
          respondedAt: nowIso,
          reviewedBy: actor.id,
          reviewedAt: nowIso,
          reviewNote: note ?? null,
          updatedAt: nowIso,
        })
        .where(eq(connectionRequests.id, id));

      // 2. Gan bai sic cho client (single source of truth).
      await db
        .update(clientProfiles)
        .set({ assignedCounselorId: request.counselorId, updatedAt: nowIso })
        .where(eq(clientProfiles.userId, request.clientId));

      // 3. Tao chat thread client <-> bai sic (non-fatal).
      let chatThread: Awaited<ReturnType<ChatService['getOrCreateThread']>> | null = null;
      try {
        chatThread = await chatService.getOrCreateThread(request.clientId, request.counselorId);
      } catch (err) {
        logger.warn(
          { err, clientId: request.clientId, counselorId: request.counselorId },
          'Supervisor approve: getOrCreateThread failed',
        );
      }

      // 4. Cancel peer pending cung client (giong accept — chi 1 bai sic duoc gan).
      const peerPendingRows = await db
        .select({ id: connectionRequests.id })
        .from(connectionRequests)
        .where(
          and(
            eq(connectionRequests.clientId, request.clientId),
            ne(connectionRequests.id, id),
            eq(connectionRequests.status, 'pending'),
            isNull(connectionRequests.deletedAt),
          ),
        );
      const peerPending = peerPendingRows.map((p) => p.id);
      if (peerPending.length > 0) {
        await db
          .update(connectionRequests)
          .set({ status: 'cancelled', respondedAt: nowIso, updatedAt: nowIso })
          .where(
            and(
              eq(connectionRequests.clientId, request.clientId),
              ne(connectionRequests.id, id),
              eq(connectionRequests.status, 'pending'),
            ),
          );
        for (const peerId of peerPending) {
          await audit.record({
            actorId: actor.id,
            action: 'cancel',
            entity: 'connection_request',
            entityId: peerId,
            metadata: {
              clientId: request.clientId,
              via: 'peer_approved',
              triggeredBy: id,
            },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
          });
        }
      }

      // 5. Alert cho client biet da duyet.
      const counselorName = (await findUserFullName(request.counselorId)) ?? 'Tham vấn viên';
      await db.insert(alerts).values({
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId: request.clientId,
        counselorId: request.counselorId,
        severity: 'low',
        type: 'connection_approved',
        title: `Yêu cầu kết nối của bạn đã được duyệt`,
        description: `${counselorName} đã được giám sát viên duyệt cho bạn. Bạn có thể chat ngay với tham vấn viên.`,
        triggeredAt: nowIso,
        status: 'pending',
        assignedTo: request.clientId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      // 6. Audit.
      await audit.record({
        actorId: actor.id,
        action: 'approve',
        entity: 'connection_request',
        entityId: id,
        metadata: {
          clientId: request.clientId,
          counselorId: request.counselorId,
          peerCancelledCount: peerPending.length,
          hasNote: !!note,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await findRequest(id);
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          counselorName,
          status: updated!.status,
          respondedAt: updated!.respondedAt,
          reviewedAt: updated!.reviewedAt,
          reviewNote: updated!.reviewNote,
        },
        peerCancelled: peerPending,
        chatThreadId: chatThread?.id ?? null,
      });
    }),
  );

  /**
   * POST /api/v1/connection-requests/:id/supervisor-reject
   * Supervisor tu choi yeu cau.
   *
   * - Khong co `suggestedCounselorId` → `status='declined'`.
   * - Co `suggestedCounselorId` → tao request moi `origin='supervisor'`,
   *   `status='awaiting_client'` cho client xac nhan.
   */
  router.post(
    '/:id/supervisor-reject',
    requireAuth,
    TRIAGE,
    clinicalLimiter,
    validate({ params: idParamSchema, body: supervisorRejectSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as { id: string };
      const actor = req.user!;
      const { reason, suggestedCounselorId } = req.body as z.infer<typeof supervisorRejectSchema>;

      const request = await findRequest(id);
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanSupervisorReview(request, {
        id: actor.id,
        role: actor.role,
      });
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const nowIso = new Date().toISOString();

      // 1. Request goc -> declined.
      await db
        .update(connectionRequests)
        .set({
          status: 'declined',
          respondedAt: nowIso,
          declineReason: reason,
          reviewedBy: actor.id,
          reviewedAt: nowIso,
          reviewNote: reason,
          updatedAt: nowIso,
        })
        .where(eq(connectionRequests.id, id));

      // Yêu cầu chuyển sang `declined` → client không được thấy counselor này
      // nữa trong danh sách gợi ý (§6.2). Xoá cache ranking tương ứng.
      await invalidateMatchCache(request.clientId);

      // 2. Neu co de xuat bai sic → tao request moi cho client xac nhan.
      let suggestion: { id: string; counselorId: string; status: ConnectionStatus } | null = null;
      if (suggestedCounselorId) {
        // Bai sic de xuat phai ton tai + role therapist.
        const suggestedRows = await db
          .select({ id: users.id, role: users.role })
          .top(1)
          .from(users)
          .where(and(eq(users.id, suggestedCounselorId), isNull(users.deletedAt)));
        if (!suggestedRows[0] || suggestedRows[0].role !== 'therapist') {
          throw AppError.notFound('tham van vien de xuat');
        }

        const suggestionId = generateConnectionRequestId();
        await db.insert(connectionRequests).values({
          id: suggestionId,
          clientId: request.clientId,
          counselorId: suggestedCounselorId,
          status: 'awaiting_client',
          message: request.message ?? null,
          proposedAt: request.proposedAt ?? null,
          respondedAt: null,
          declineReason: null,
          sessionId: null,
          raceGroupId: null,
          raceExpiresAt: null,
          racePosition: null,
          origin: 'supervisor',
          reviewedBy: actor.id,
          reviewedAt: nowIso,
          reviewNote: reason,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        suggestion = { id: suggestionId, counselorId: suggestedCounselorId, status: 'awaiting_client' };

        // Audit cho request de xuat.
        await audit.record({
          actorId: actor.id,
          action: 'suggest',
          entity: 'connection_request',
          entityId: suggestionId,
          metadata: {
            clientId: request.clientId,
            counselorId: suggestedCounselorId,
            sourceRequestId: id,
          },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
      }

      // 3. Alert cho client.
      await db.insert(alerts).values({
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId: request.clientId,
        counselorId: request.counselorId,
        severity: suggestion ? 'medium' : 'medium',
        type: suggestion ? 'connection_suggested' : 'connection_declined',
        title: suggestion
          ? 'Giám sát viên đã đề xuất tham vấn viên khác cho bạn'
          : 'Yêu cầu kết nối của bạn chưa được duyệt',
        description: suggestion
          ? `Lý do: ${reason}. Bạn có thể đồng ý hoặc từ chối đề xuất này.`
          : `Lý do: ${reason}. Bạn có thể gửi yêu cầu tới tham vấn viên khác.`,
        triggeredAt: nowIso,
        status: 'pending',
        assignedTo: request.clientId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      // 4. Audit request goc.
      await audit.record({
        actorId: actor.id,
        action: 'reject',
        entity: 'connection_request',
        entityId: id,
        metadata: {
          clientId: request.clientId,
          counselorId: request.counselorId,
          suggestedCounselorId: suggestedCounselorId ?? null,
          suggestionRequestId: suggestion?.id ?? null,
          reasonLength: reason.length,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await findRequest(id);
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          status: updated!.status,
          respondedAt: updated!.respondedAt,
          declineReason: updated!.declineReason,
          reviewedAt: updated!.reviewedAt,
          reviewNote: updated!.reviewNote,
        },
        suggestion,
      });
    }),
  );

  /**
   * POST /api/v1/connection-requests/:id/client-accept-suggestion
   * Client xac nhan de xuat cua supervisor → gan bai sic + tao chat thread.
   */
  router.post(
    '/:id/client-accept-suggestion',
    requireAuth,
    CLIENT_ONLY,
    clinicalLimiter,
    validate({ params: idParamSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as { id: string };
      const actorId = req.user!.id;

      const request = await findRequest(id);
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanClientAcceptSuggestion(request, actorId);
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const nowIso = new Date().toISOString();

      // 1. Request -> accepted.
      await db
        .update(connectionRequests)
        .set({ status: 'accepted', respondedAt: nowIso, updatedAt: nowIso })
        .where(eq(connectionRequests.id, id));

      // 2. Gan bai sic cho client.
      await db
        .update(clientProfiles)
        .set({ assignedCounselorId: request.counselorId, updatedAt: nowIso })
        .where(eq(clientProfiles.userId, request.clientId));

      // 3. Tao chat thread (non-fatal).
      let chatThread: Awaited<ReturnType<ChatService['getOrCreateThread']>> | null = null;
      try {
        chatThread = await chatService.getOrCreateThread(request.clientId, request.counselorId);
      } catch (err) {
        logger.warn(
          { err, clientId: request.clientId, counselorId: request.counselorId },
          'Client accept suggestion: getOrCreateThread failed',
        );
      }

      // 4. Cancel peer pending cung client.
      const peerPendingRows = await db
        .select({ id: connectionRequests.id })
        .from(connectionRequests)
        .where(
          and(
            eq(connectionRequests.clientId, request.clientId),
            ne(connectionRequests.id, id),
            eq(connectionRequests.status, 'pending'),
            isNull(connectionRequests.deletedAt),
          ),
        );
      const peerPending = peerPendingRows.map((p) => p.id);
      if (peerPending.length > 0) {
        await db
          .update(connectionRequests)
          .set({ status: 'cancelled', respondedAt: nowIso, updatedAt: nowIso })
          .where(
            and(
              eq(connectionRequests.clientId, request.clientId),
              ne(connectionRequests.id, id),
              eq(connectionRequests.status, 'pending'),
            ),
          );
      }

      // 5. Alert cho client.
      const counselorName = (await findUserFullName(request.counselorId)) ?? 'Tham vấn viên';
      await db.insert(alerts).values({
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId: request.clientId,
        counselorId: request.counselorId,
        severity: 'low',
        type: 'connection_accepted',
        title: `${counselorName} đã được chấp nhận yêu cầu kết nối`,
        description: 'Bạn có thể chat ngay với tham vấn viên — không cần đợi lịch hẹn.',
        triggeredAt: nowIso,
        status: 'pending',
        assignedTo: request.clientId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      // 6. Audit.
      await audit.record({
        actorId,
        action: 'accept',
        entity: 'connection_request',
        entityId: id,
        metadata: {
          clientId: request.clientId,
          counselorId: request.counselorId,
          via: 'client_accepted_suggestion',
          peerCancelledCount: peerPending.length,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await findRequest(id);
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          counselorName,
          status: updated!.status,
          respondedAt: updated!.respondedAt,
        },
        peerCancelled: peerPending,
        chatThreadId: chatThread?.id ?? null,
      });
    }),
  );

  /**
   * POST /api/v1/connection-requests/:id/client-reject-suggestion
   * Client tu choi de xuat cua supervisor → `status='cancelled'`.
   */
  router.post(
    '/:id/client-reject-suggestion',
    requireAuth,
    CLIENT_ONLY,
    clinicalLimiter,
    validate({ params: idParamSchema }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as { id: string };
      const actorId = req.user!.id;

      const request = await findRequest(id);
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanClientRejectSuggestion(request, actorId);
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const nowIso = new Date().toISOString();
      await db
        .update(connectionRequests)
        .set({ status: 'cancelled', respondedAt: nowIso, updatedAt: nowIso })
        .where(eq(connectionRequests.id, id));

      await audit.record({
        actorId,
        action: 'cancel',
        entity: 'connection_request',
        entityId: id,
        metadata: {
          clientId: request.clientId,
          counselorId: request.counselorId,
          by: 'client',
          via: 'rejected_suggestion',
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await findRequest(id);
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          status: updated!.status,
          respondedAt: updated!.respondedAt,
        },
      });
    }),
  );

  /**
   * POST /api/v1/connection-requests/:id/accept
   * Counselor accept yeu cau.
   *
   * Phase D: DUONG CU BI CHAN. Viec gan bai toan cho bai sic la quyet dinh
   * cua giam sat vien — neu bai toan tu accept, kenh duyet bi bo qua.
   * Bac si chi con the decline (tu choi) de giam sat vien xem xet lai.
   *
   * Phase 1 implementation (khong LLM):
   *  - Set status=accepted, respondedAt=now.
   *  - Set `client_profiles.assigned_counselor_id` = counselorId.
   *  - Cancel peer pending khac CUNG CLIENT (status=cancelled, audit tung
   *    request qua metadata via='peer_accepted' + actorId=counselor).
   *  - Audit via='accept' tren request duoc accept.
   *  - Alert cho client (type=connection_accepted).
   *  - KHONG tao session (Phase 4 LLM will fill).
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

      // Chan duong cu: bac si khong duoc tu nhan client.
      const selfAcceptErr = assertCounselorCannotSelfAccept(req.user!.role);
      if (selfAcceptErr) {
        throw new AppError(ERROR_CODES.FORBIDDEN, selfAcceptErr);
      }

      const request = await findRequest(id);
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

      const nowIso = new Date().toISOString();
      const counselorName = (await findUserFullName(request.counselorId)) ?? req.user!.fullName;

      // 1. Request -> accepted.
      await db
        .update(connectionRequests)
        .set({ status: 'accepted', respondedAt: nowIso, sessionId: null, updatedAt: nowIso })
        .where(eq(connectionRequests.id, id));

      // 2. Cap nhat ClientProfile.assigned_counselor_id (single source of truth).
      await db
        .update(clientProfiles)
        .set({ assignedCounselorId: request.counselorId, updatedAt: nowIso })
        .where(eq(clientProfiles.userId, request.clientId));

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
      const peerPendingRows = await db
        .select({ id: connectionRequests.id })
        .from(connectionRequests)
        .where(
          and(
            eq(connectionRequests.clientId, request.clientId),
            ne(connectionRequests.id, id),
            eq(connectionRequests.status, 'pending'),
            isNull(connectionRequests.deletedAt),
          ),
        );
      const peerPending = peerPendingRows.map((p) => p.id);

      // 4. Cancel peer pending (query bulk update).
      if (peerPending.length > 0) {
        await db
          .update(connectionRequests)
          .set({ status: 'cancelled', respondedAt: nowIso, updatedAt: nowIso })
          .where(
            and(
              eq(connectionRequests.clientId, request.clientId),
              ne(connectionRequests.id, id),
              eq(connectionRequests.status, 'pending'),
            ),
          );

        // Audit tung peer-cancel (action='cancel', actor=counselor da accept,
        // via='peer_accepted' de phan biet voi client tu cancel).
        for (const peerId of peerPending) {
          await audit.record({
            actorId,
            action: 'cancel',
            entity: 'connection_request',
            entityId: peerId,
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
      await db.insert(alerts).values({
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
        triggeredAt: nowIso,
        status: 'pending',
        assignedTo: request.clientId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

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
          const scheduled = await scheduleWithLlm(db, {
            counselorId: request.counselorId,
            counselorName,
            clientId: request.clientId,
            clientName: req.user!.fullName, // tên người gọi accept (counselor), dùng làm fallback
            proposedAt: request.proposedAt ? new Date(request.proposedAt) : null,
            horizonDays: 14,
            notes: `AI-de xuat tu connection request ${id}. Counselor vui long xac nhan hoac dieu chinh truoc khi gui client.`,
          });
          let session: typeof proposedSession = null;
          if (scheduled.session) {
            await db
              .update(connectionRequests)
              .set({ sessionId: scheduled.session.sessionId, updatedAt: nowIso })
              .where(eq(connectionRequests.id, id));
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
            await db.insert(alerts).values({
              id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              clientId: request.clientId,
              counselorId: request.counselorId,
              severity: 'medium',
              type: 'ai_proposed_session',
              title: 'AI đã đề xuất lịch hẹn — vui lòng xác nhận',
              description: `Buoi hen lan dau da duoc tao (status=proposed) luc ${new Date(
                scheduled.session.startsAt,
              ).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}. Vui long xac nhan hoac dieu chinh truoc khi gui client.${scheduled.rationale ? `\nLy do: ${scheduled.rationale}` : ''}`,
              triggeredAt: nowIso,
              status: 'pending',
              assignedTo: request.counselorId,
              createdAt: nowIso,
              updatedAt: nowIso,
            });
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

      const updated = await findRequest(id);
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          counselorName: (await findUserFullName(updated!.counselorId)) ?? null,
          status: updated!.status,
          respondedAt: updated!.respondedAt,
          sessionId: updated!.sessionId,
          terminateReason: updated!.terminateReason,
          terminatedBy: updated!.terminatedBy,
        },
        peerCancelled: peerPending,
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

      const request = await findRequest(id);
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanRespond(request, actorId, 'decline');
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const nowIso = new Date().toISOString();
      await db
        .update(connectionRequests)
        .set({ status: 'declined', respondedAt: nowIso, declineReason, updatedAt: nowIso })
        .where(eq(connectionRequests.id, id));

      // Yêu cầu chuyển sang `declined` → client không được thấy counselor này
      // nữa trong danh sách gợi ý (§6.2). Xoá cache ranking tương ứng.
      await invalidateMatchCache(request.clientId);

      const counselorName = (await findUserFullName(request.counselorId)) ?? req.user!.fullName;

      // Alert cho client biet bi tu choi + ly do.
      await db.insert(alerts).values({
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId: request.clientId,
        counselorId: request.counselorId,
        severity: 'medium',
        type: 'connection_declined',
        title: `${counselorName} đã từ chối yêu cầu kết nối`,
        description: `Lý do: ${declineReason}. Bạn có thể gửi yêu cầu tới tham vấn viên khác.`,
        triggeredAt: nowIso,
        status: 'pending',
        assignedTo: request.clientId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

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

      const updated = await findRequest(id);
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          counselorName: (await findUserFullName(updated!.counselorId)) ?? null,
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

      const request = await findRequest(id);
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanCancel(request, actorId);
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const nowIso = new Date().toISOString();
      await db
        .update(connectionRequests)
        .set({ status: 'cancelled', respondedAt: nowIso, updatedAt: nowIso })
        .where(eq(connectionRequests.id, id));

      await audit.record({
        actorId,
        action: 'cancel',
        entity: 'connection_request',
        entityId: id,
        metadata: { counselorId: request.counselorId, by: 'client' },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await findRequest(id);
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          counselorName: (await findUserFullName(updated!.counselorId)) ?? null,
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

      const request = await findRequest(id);
      if (!request) throw AppError.notFound('yeu cau ket noi');

      const err = assertCanTerminate(request, actorId, actorRole);
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const nowIso = new Date().toISOString();
      const terminatedBy: 'client' | 'therapist' = actorRole;

      // 1. Request -> terminated (giu sessionId de audit, neu co).
      await db
        .update(connectionRequests)
        .set({
          status: 'terminated',
          respondedAt: nowIso,
          terminateReason: reason,
          terminatedBy,
          updatedAt: nowIso,
        })
        .where(eq(connectionRequests.id, id));

      // 2. Clear ClientProfile.assigned_counselor_id (single source of truth).
      //    CHI clear neu assigned_counselor_id == counselorId (tranh race voi
      //    supervisor reassign).
      const cleared = await db
        .update(clientProfiles)
        .set({ assignedCounselorId: null, updatedAt: nowIso })
        .where(
          and(
            eq(clientProfiles.userId, request.clientId),
            eq(clientProfiles.assignedCounselorId, request.counselorId),
          ),
        )
        .execute();
      const profileCleared = rowsAffected(cleared);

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
          profileCleared,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await findRequest(id);
      res.json({
        request: {
          id: updated!.id,
          counselorId: updated!.counselorId,
          counselorName: (await findUserFullName(updated!.counselorId)) ?? null,
          status: updated!.status,
          respondedAt: updated!.respondedAt,
          terminateReason: updated!.terminateReason,
          terminatedBy: updated!.terminatedBy,
        },
        assignedCounselorCleared: profileCleared > 0,
      });
    }),
  );

  // generalLimiter chi danh cho POST root; mounted o day de khong anh huwong cac
  // GET khac.
  router.use('/', generalLimiter);

  // ─── Q1 D+ Race Group Endpoints ──────────────────────────────────────────────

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
  db: Db,
  input: ScheduleWithLlmInput,
): Promise<ScheduleWithLlmResult> {
  // 1. Try LLM.
  let llmResult: Awaited<ReturnType<typeof runSchedulingOrchestrator>> | null = null;
  let llmError: string | null = null;
  try {
    llmResult = await runSchedulingOrchestrator(db, {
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
    const picked = await pickAndCreateProposedSession(db, {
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
