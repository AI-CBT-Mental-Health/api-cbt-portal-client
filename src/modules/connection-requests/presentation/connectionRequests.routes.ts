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
  clientProfiles,
  connectionRequests,
  intakeVersions,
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
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';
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
import {
  runSchedulingOrchestrator,
  OrchestratorTimeoutError,
} from '../application/toolOrchestrator.js';
import { logger } from '../../../core/logger/logger.js';
import { ChatService } from '../../chat/domain/chatService.js';
import { cacheInvalidate } from '../../../core/cache/index.js';
import { IntakeService } from '../../intake/application/IntakeService.js';
import { CounselorsService } from '../../counselors/application/CounselorsService.js';
import { RecommendationHistoryService } from '../../matching/application/RecommendationHistoryService.js';
import {
  hasNewerIntake,
  isLegacySource,
  normalizePageLimit,
  supportsIntake,
  validateRecommendationSource,
  type MatchableCounselorLike,
} from '../domain/recommendationSource.js';
import type { CaseFormulation } from '../../intake/domain/caseFormulation.js';

const COUNSELOR_UP = roleGuard('therapist', 'supervisor', 'admin');
const CLIENT_ONLY = roleGuard('client');
const TRIAGE = roleGuard('supervisor', 'admin');

const createSchema = z.object({
  counselorId: z.string().min(1).max(64),
  /**
   * Lượt gợi ý đã sinh ra lựa chọn counselor này.
   *
   * Bắt buộc: yêu cầu kết nối phải truy vết được về đúng intake version và
   * đúng lựa chọn của AI mà client đã thấy, thay vì tin counselorId trần.
   */
  recommendationRunId: z.string().min(1).max(64),
  /**
   * Phiên bản đánh giá mà client đang xem lúc sinh gợi ý. Bắt buộc để yêu cầu
   * không bị gắn nhầm sang một bản intake mới hơn.
   */
  intakeVersionId: z.string().min(1).max(64),
  message: z.string().max(1000).nullable().optional(),
  proposedAt: z.coerce.date().nullable().optional(),
});

const declineSchema = z.object({
  declineReason: z.string().min(1, 'Vui lòng nhập lý do từ chối').max(500),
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
const supervisorRejectSchema = z
  .object({
    reason: z.string().min(1, 'Vui lòng nhập lý do').max(1000),
    suggestedCounselorId: z.string().min(1).max(64).optional(),
    /**
     * Lượt gợi ý chứa lựa chọn tham vấn viên được đề xuất.
     *
     * Tùy chọn cho yêu cầu legacy, nhưng BẮT BUỘC khi có `suggestedCounselorId`:
     * đề xuất phải là một lựa chọn có thật trong lịch sử, không phải id tự do.
     */
    recommendationRunId: z.string().min(1).max(64).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.suggestedCounselorId && !value.recommendationRunId) {
      ctx.addIssue({
        code: 'custom',
        path: ['recommendationRunId'],
        message: 'Cần recommendationRunId khi đề xuất tham vấn viên khác',
      });
    }
  });

/** Query của `GET /connection-requests/:id/recommendations`. */
const recommendationHistoryQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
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
  status: z
    .enum([
      'pending',
      'all',
      'approved',
      'declined',
      'awaiting_client',
      'accepted',
      'cancelled',
      'terminated',
    ])
    .default('pending'),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export function createConnectionRequestsRouter(db: Db): Router {
  const router = Router();
  const chatService = new ChatService(db);
  const audit = new AuditService(db);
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

  /**
   * Tên hiển thị của user theo góc nhìn client.
   *
   * Client KHÔNG BAO GIỜ được thấy tên pháp lý của therapist — chỉ thấy
   * `Biệt danh (@mã định danh)`. `Họ + ***` không phân biệt được hai người
   * trùng họ nên đã bị thay bằng format có mã định danh.
   */
  const findUserDisplayIdentity = async (userId: string): Promise<string | null> => {
    const rows = await db
      .select({ nickname: users.nickname, uniqueCode: users.uniqueCode })
      .top(1)
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)));
    const found = rows[0];
    if (!found) return null;
    return formatDisplayIdentity(found.nickname, found.uniqueCode);
  };

  /**
   * Tên hiển thị của chính người gọi (dùng khi tạo alert/nội dung gửi cho
   * bên đối diện). Không dùng `req.user.fullName` vì đó là tên pháp lý —
   * client không được thấy tên thật của bác sĩ.
   */
  const findCallerDisplayIdentity = async (userId: string): Promise<string | null> => {
    return findUserDisplayIdentity(userId);
  };

  /**
   * Kiểm chứng một lựa chọn tham vấn viên có nguồn gốc thật trong lịch sử gợi ý
   * AI của ĐÚNG client, ĐÚNG phiên bản đánh giá, và còn phù hợp hiện tại.
   *
   * `requireCurrent` true (tạo yêu cầu mới): lượt gợi ý phải đang hiện hành.
   * `requireCurrent` false (duyệt/đề xuất một lựa chọn lịch sử): chấp nhận lượt
   * cũ nhưng vẫn đối chiếu formulation HIỆN TẠI bằng `supportsIntake` để không
   * gán một tham vấn viên không còn đủ năng lực.
   */
  const assertRecommendationSource = async (
    target: Db,
    input: {
      clientId: string;
      counselorId: string;
      recommendationRunId: string;
      intakeVersionId?: string | null;
      requireCurrent: boolean;
    },
  ): Promise<{ runId: string; intakeVersionId: string }> => {
    const { run, choice } = await new RecommendationHistoryService(target).findChoice({
      clientId: input.clientId,
      recommendationRunId: input.recommendationRunId,
      intakeVersionId: input.intakeVersionId ?? undefined,
      counselorId: input.counselorId,
      requireCurrent: input.requireCurrent,
    });

    const current = await new IntakeService(target, { mode: 'review' }).findLatestForMatching(
      input.clientId,
    );
    const sourceErr = validateRecommendationSource({
      clientId: input.clientId,
      counselorId: input.counselorId,
      intakeVersionId: input.intakeVersionId,
      recommendationRunId: input.recommendationRunId,
      run,
      choice,
      currentIntakeVersionId: current?.versionId ?? null,
      requireCurrent: input.requireCurrent,
    });
    if (sourceErr) throw new AppError(ERROR_CODES.CONFLICT, sourceErr);

    const counselor = await new CounselorsService(target).findByUserOrProfileId(input.counselorId);
    if (
      !counselor ||
      !supportsIntake(counselor as unknown as MatchableCounselorLike, {
        formulation: current?.formulation ?? null,
        ageGroup: current?.ageGroup ?? null,
      })
    ) {
      throw new AppError(
        ERROR_CODES.CONFLICT,
        'Tham vấn viên không còn phù hợp với đánh giá hiện tại của khách hàng',
      );
    }

    return { runId: run.id, intakeVersionId: run.intakeVersionId };
  };

  /**
   * Tham vấn viên phải tồn tại, đúng vai trò và tài khoản đang hoạt động.
   *
   * Dùng cho yêu cầu legacy (không có `recommendationRunId` để đối chiếu với
   * lịch sử gợi ý), và cho lần tạo yêu cầu mới.
   */
  const assertActiveTherapist = async (
    therapistId: string,
    resource = 'tham vấn viên',
  ): Promise<void> => {
    const rows = await db
      .select({ id: users.id, role: users.role, status: users.status })
      .top(1)
      .from(users)
      .where(and(eq(users.id, therapistId), isNull(users.deletedAt)));
    const found = rows[0];
    if (!found || found.role !== 'therapist') throw AppError.notFound(resource);
    if (found.status !== 'active') {
      throw new AppError(ERROR_CODES.ACCOUNT_INACTIVE, `${resource} hiện không hoạt động`);
    }
  };

  /**
   * Kiểm tra lại tư cách của tham vấn viên ngay trước khi gán cho client.
   *
   * - Yêu cầu CÓ nguồn gốc (`recommendationRunId`): đối chiếu lại lịch sử gợi ý
   *   với `currentOnly: false` — lựa chọn phải có thật trong lượt gợi ý đó,
   *   đồng thời service kiểm tra chủ sở hữu, phiên bản đánh giá và tư cách hiện
   *   tại của tham vấn viên.
   * - Yêu cầu legacy (không có run): chỉ kiểm tra tài khoản đang hoạt động.
   */
  const recheckTherapistForAssignment = async (request: {
    clientId: string;
    counselorId: string;
    recommendationRunId: string | null;
    intakeVersionId?: string | null;
  }): Promise<void> => {
    if (!request.recommendationRunId) {
      await assertActiveTherapist(request.counselorId);
      return;
    }
    await assertRecommendationSource(db, {
      clientId: request.clientId,
      counselorId: request.counselorId,
      recommendationRunId: request.recommendationRunId,
      intakeVersionId: request.intakeVersionId ?? null,
      requireCurrent: false,
    });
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
      logger.warn({ err: (err as Error).message, clientId }, 'invalidateMatchCache failed');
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

      // Counselor ton tai + role=therapist + tai khoan dang hoat dong?
      await assertActiveTherapist(body.counselorId, 'counselor');

      const { id, now } = await db.transaction(
        async (tx) => {
          // Serialize requests for the same client, including concurrent browser tabs.
          await tx.select({ id: users.id }).from(users).where(eq(users.id, clientId));
          const existingRequests = await tx
            .select()
            .from(connectionRequests)
            .where(
              and(
                eq(connectionRequests.clientId, clientId),
                eq(connectionRequests.counselorId, body.counselorId),
                isNull(connectionRequests.deletedAt),
              ),
            );
          // Client pending count.
          const pendingRows = await tx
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
          const profileRows = await tx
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
            existingRequests,
          });
          if (validationMsg) {
            throw new AppError(ERROR_CODES.CONFLICT, validationMsg);
          }

          // Lựa chọn phải thuộc lượt gợi ý của ĐÚNG client, ĐÚNG phiên bản đánh
          // giá client gửi kèm, và tham vấn viên vẫn còn đủ năng lực phục vụ.
          // Chạy trong transaction để run/version ghi xuống cùng lúc với yêu cầu.
          const { intakeVersionId } = await assertRecommendationSource(tx as unknown as Db, {
            clientId,
            counselorId: body.counselorId,
            recommendationRunId: body.recommendationRunId,
            intakeVersionId: body.intakeVersionId,
            requireCurrent: true,
          });

          const id = generateConnectionRequestId();
          const now = new Date().toISOString();
          await tx.insert(connectionRequests).values({
            id,
            clientId,
            counselorId: body.counselorId,
            status: 'pending',
            message: body.message ?? null,
            proposedAt: body.proposedAt ? body.proposedAt.toISOString() : null,
            respondedAt: null,
            declineReason: null,
            sessionId: null,
            recommendationRunId: body.recommendationRunId,
            intakeVersionId,
            createdAt: now,
            updatedAt: now,
          });

          return { id, now };
        },
        { isolationLevel: 'serializable' },
      );

      // Alert cho counselor biet co yeu cau moi.
      // Tên người gọi phải là BIỆT DANH + mã định danh — therapist không
      // được thấy tên pháp lý của client.
      const clientDisplayName = (await findCallerDisplayIdentity(req.user!.id)) ?? 'Bệnh nhân';
      await db.insert(alerts).values({
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId,
        counselorId: body.counselorId,
        severity: 'medium',
        type: 'connection_request',
        title: `${clientDisplayName} muon ket noi`,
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
      const limit = Math.max(1, Math.min(200, Number(req.query['limit']) || 50));
      const page = Math.max(1, Number(req.query['page']) || 1);
      const rows = await db
        .select({
          request: connectionRequests,
          counselorName: users.fullName,
          counselorNickname: users.nickname,
          counselorUniqueCode: users.uniqueCode,
        })
        .from(connectionRequests)
        .innerJoin(users, eq(users.id, connectionRequests.counselorId))
        .where(
          and(eq(connectionRequests.clientId, req.user!.id), isNull(connectionRequests.deletedAt)),
        )
        .orderBy(
          sql`CASE ${connectionRequests.status} WHEN 'awaiting_client' THEN 0 WHEN 'pending' THEN 1 WHEN 'approved' THEN 2 WHEN 'accepted' THEN 3 WHEN 'declined' THEN 4 WHEN 'cancelled' THEN 5 WHEN 'terminated' THEN 6 ELSE 99 END`,
          desc(connectionRequests.createdAt),
          desc(connectionRequests.id),
        )
        .offset((page - 1) * limit)
        .fetch(limit);
      const [totals] = await db
        .select({ total: count() })
        .from(connectionRequests)
        .where(
          and(eq(connectionRequests.clientId, req.user!.id), isNull(connectionRequests.deletedAt)),
        );

      const statusCounts = await db
        .select({
          status: connectionRequests.status,
          origin: connectionRequests.origin,
          count: count(),
        })
        .from(connectionRequests)
        .where(
          and(eq(connectionRequests.clientId, req.user!.id), isNull(connectionRequests.deletedAt)),
        )
        .groupBy(connectionRequests.status, connectionRequests.origin);
      // Map ra shape gon cho FE.
      // Client xem request cua minh: ten hien thi la `Bien danh (@ma)` — KHONG
      // phai ten phap ly (dau cho client lien lac ngoai he thong qua kenh nay).
      const items = rows.map((row) => ({
        id: row.request.id,
        counselorId: row.request.counselorId,
        counselorName: formatDisplayIdentity(row.counselorNickname, row.counselorUniqueCode),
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
      const [profile] = await db
        .select({ assignedCounselorId: clientProfiles.assignedCounselorId })
        .from(clientProfiles)
        .where(and(eq(clientProfiles.userId, req.user!.id), isNull(clientProfiles.deletedAt)));
      res.json({
        requests: items,
        total: Number(totals?.total ?? 0),
        summary: {
          awaiting: statusCounts
            .filter((row) => row.status === 'awaiting_client')
            .reduce((sum, row) => sum + Number(row.count), 0),
          active: statusCounts
            .filter((row) => ['accepted', 'approved'].includes(row.status))
            .reduce((sum, row) => sum + Number(row.count), 0),
          closed: statusCounts
            .filter((row) => ['declined', 'cancelled', 'terminated'].includes(row.status))
            .reduce((sum, row) => sum + Number(row.count), 0),
          pending: statusCounts
            .filter((row) => row.status === 'pending' && row.origin === 'client')
            .reduce((sum, row) => sum + Number(row.count), 0),
        },
        page,
        limit,
        assignedCounselorId: profile?.assignedCounselorId ?? null,
      });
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
      const q = (req as unknown as { validatedQuery: z.infer<typeof listQuery> }).validatedQuery;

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
          clientNickname: users.nickname,
          clientUniqueCode: users.uniqueCode,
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

      // Therapist chi thay `Bien danh (@ma)`; supervisor/admin thay full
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
        // Therapist xem inbox: chi thay `Bien danh (@ma)` + khong co email.
        return {
          ...base,
          clientName: formatDisplayIdentity(row.clientNickname, row.clientUniqueCode),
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
      const q = (req as unknown as { validatedQuery: z.infer<typeof reviewQuery> }).validatedQuery;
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

      // Lay intake cho cac client trong danh sach — 1 query/client, khong N+1
      // theo tung request. Chỉ lấy client của `pageRows` (dòng thừa đã cắt).
      //
      // Mỗi yêu cầu gắn với MỘT phiên bản đánh giá (`intakeVersionId`) tại lúc
      // gợi ý. Giám sát viên phải thấy đúng phiên bản đó, không phải bản mới
      // nhất — nếu client đã nộp lại, quyết định duyệt sẽ dựa trên dữ liệu cũ.
      // Yêu cầu legacy (không có version) không có intake để đối chiếu.
      const reviewIntakeService = new IntakeService(db, { mode: 'review' });
      const clientIds = [...new Set(pageRows.map((r) => r.request.clientId))];
      const currentIntakeByClient = new Map<
        string,
        Awaited<ReturnType<IntakeService['findForReview']>>
      >();
      for (const clientId of clientIds) {
        try {
          currentIntakeByClient.set(clientId, await reviewIntakeService.findForReview(clientId));
        } catch {
          // Client chưa đánh giá / chưa có bản ghi → không có gì để so sánh.
        }
      }
      const intakeByVersion = new Map<string, Awaited<ReturnType<IntakeService['findForReview']>>>();
      for (const row of pageRows) {
        const versionId = row.request.intakeVersionId;
        if (!versionId) continue;
        const key = `${row.request.clientId}:${versionId}`;
        if (intakeByVersion.has(key)) continue;
        try {
          intakeByVersion.set(
            key,
            await reviewIntakeService.findVersionForReview(row.request.clientId, versionId),
          );
        } catch (err) {
          logger.warn(
            { err, clientId: row.request.clientId, versionId },
            'Connection review: intake version unavailable',
          );
        }
      }

      // Counselor name cho context (supervisor duyet ai).
      const counselorIds = [...new Set(pageRows.map((r) => r.request.counselorId))];
      const counselorRows =
        counselorIds.length > 0
          ? await db
              .select({ id: users.id, fullName: users.fullName })
              .from(users)
              .where(inArray(users.id, counselorIds))
          : [];
      const counselorById = new Map(counselorRows.map((c) => [c.id, c.fullName] as const));

      const items = pageRows.map((row) => {
        const versionId = row.request.intakeVersionId;
        const intake = versionId
          ? (intakeByVersion.get(`${row.request.clientId}:${versionId}`) ?? null)
          : null;
        const current = currentIntakeByClient.get(row.request.clientId) ?? null;
        return {
          id: row.request.id,
          clientId: row.request.clientId,
          clientName: row.clientName ?? null,
          clientEmail: row.clientEmail ?? null,
          counselorId: row.request.counselorId,
          counselorName: counselorById.get(row.request.counselorId) ?? null,
          status: row.request.status,
          origin: row.request.origin ?? 'client',
          recommendationRunId: row.request.recommendationRunId ?? null,
          intakeVersionId: versionId ?? null,
          /**
           * Yêu cầu tạo trước khi có versioning không gắn được với phiên bản
           * nào → đánh dấu legacy để UI cảnh báo và bỏ trống phần intake.
           */
          legacySource: isLegacySource(versionId),
          /**
           * Client đã nộp đánh giá mới sau khi sinh gợi ý → giám sát viên đang
           * duyệt trên dữ liệu cũ, cần biết trước khi quyết định.
           */
          hasNewerIntake: hasNewerIntake(versionId, current?.versionId ?? null),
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
                // Bản ghi version chỉ chứa dữ liệu đánh giá gốc; điểm PHQ-9 /
                // GAD-7 thuộc bảng assessment riêng nên không còn ở đây.
                versionId: intake.versionId,
                intakeVersionId: intake.versionId,
                intakeText: intake.intakeText,
                safetyAnswer: intake.safetyAnswer,
                ageGroup: intake.ageGroup ?? null,
                formulation: intake.formulation,
                consentRecordedAt: intake.consentRecordedAt,
                createdAt: intake.createdAt,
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
   * GET /api/v1/connection-requests/:id/recommendations
   * Supervisor/admin xem lịch sử gợi ý chuyên gia của yêu cầu.
   *
   * Trả các lượt gợi ý của ĐÚNG client, mới nhất trước, phân trang `page`/`limit`.
   * Mỗi lượt giữ snapshot rank/explanation và `profileSnapshot` đã đóng băng, kèm
   * `sourceIntakeVersionId` để đối chiếu với phiên bản đánh giá của yêu cầu, và
   * eligibility HIỆN TẠI của từng lựa chọn (tham vấn viên còn đủ năng lực không).
   */
  router.get(
    '/:id/recommendations',
    requireAuth,
    TRIAGE,
    validate({ params: idParamSchema, query: recommendationHistoryQuery }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as { id: string };
      const q = (req as unknown as { validatedQuery: z.infer<typeof recommendationHistoryQuery> })
        .validatedQuery;

      const request = await findRequest(id);
      if (!request) throw AppError.notFound('yêu cầu kết nối');

      const { page, limit } = normalizePageLimit(q.page, q.limit);
      const history = await new RecommendationHistoryService(db).listByClient(
        request.clientId,
        page,
        limit,
      );

      const intakeService = new IntakeService(db, { mode: 'review' });
      const counselorsService = new CounselorsService(db);
      const currentIntake = await intakeService.findLatestForMatching(request.clientId);

      /**
       * Đánh giá hiện tại cho một counselor tại thời điểm gọi. Đọc từng người vì
       * năng lực hồ sơ có thể đổi sau khi gợi ý được đóng băng.
       */
      const evaluateEligibility = async (counselorId: string) => {
        const counselor = await counselorsService.findByUserOrProfileId(counselorId);
        if (!counselor) return { current: false, reason: 'không tìm thấy hồ sơ tham vấn viên' };
        const ok = supportsIntake(counselor as unknown as MatchableCounselorLike, {
          formulation: currentIntake?.formulation ?? null,
          ageGroup: currentIntake?.ageGroup ?? null,
        });
        return ok
          ? { current: true, reason: null }
          : { current: false, reason: 'không còn phù hợp với đánh giá hiện tại' };
      };

      const runs = [];
      for (const run of history.runs) {
        const choices = [];
        for (const choice of run.choices) {
          choices.push({ ...choice, eligibility: await evaluateEligibility(choice.counselorId) });
        }
        runs.push({
          ...run,
          choices,
          // Đối chiếu lượt gợi ý với phiên bản đánh giá đã lưu trên yêu cầu.
          sourceIntakeVersionId: run.intakeVersionId,
          isSourceIntakeVersion: run.intakeVersionId === request.intakeVersionId,
        });
      }

      res.json({
        runs,
        total: history.total,
        page: history.page,
        limit: history.limit,
        // Nguồn gốc của yêu cầu để FE đối chiếu với từng lượt gợi ý.
        recommendationRunId: request.recommendationRunId ?? null,
        intakeVersionId: request.intakeVersionId ?? null,
      });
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
      if (!request) throw AppError.notFound('yêu cầu kết nối');

      const err = assertCanSupervisorReview(request, {
        id: actor.id,
        role: actor.role,
      });
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      // Tư cách tham vấn viên có thể đã đổi từ lúc client gửi yêu cầu (nghỉ,
      // khoá tài khoản, đổi hồ sơ năng lực). Kiểm tra lại trước khi gán.
      await recheckTherapistForAssignment(request);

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
      const counselorName = (await findUserDisplayIdentity(request.counselorId)) ?? 'Tham vấn viên';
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
      const { reason, suggestedCounselorId, recommendationRunId } = req.body as z.infer<
        typeof supervisorRejectSchema
      >;

      const request = await findRequest(id);
      if (!request) throw AppError.notFound('yêu cầu kết nối');

      const err = assertCanSupervisorReview(request, {
        id: actor.id,
        role: actor.role,
      });
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const nowIso = new Date().toISOString();

      // 0. Đề xuất tham vấn viên: kiểm chứng lựa chọn trong lịch sử TRƯỚC khi
      //    từ chối yêu cầu gốc. Nếu lựa chọn không có thật (sai chủ, sai lượt
      //    gợi ý), yêu cầu gốc phải nguyên vẹn để giám sát viên thử lại.
      //    `currentOnly: false` vì đây là lựa chọn đã ghi trong lịch sử.
      let sourceIntakeVersionId: string | null = null;
      if (suggestedCounselorId) {
        if (recommendationRunId) {
          const source = await assertRecommendationSource(db, {
            clientId: request.clientId,
            counselorId: suggestedCounselorId,
            recommendationRunId,
            requireCurrent: false,
          });
          sourceIntakeVersionId = source.intakeVersionId;
        } else {
          // Legacy: không có lượt gợi ý để đối chiếu → chỉ kiểm tra tài khoản.
          await assertActiveTherapist(suggestedCounselorId, 'tham vấn viên được đề xuất');
        }
      }

      // 1+2. Ghi nguyên tử: request gốc -> declined, và (nếu có) tạo request
      //      đề xuất chờ client xác nhận.
      const suggestionId = suggestedCounselorId ? generateConnectionRequestId() : null;
      await db.transaction(async (tx) => {
        await tx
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

        if (suggestedCounselorId && suggestionId) {
          await tx.insert(connectionRequests).values({
            id: suggestionId,
            clientId: request.clientId,
            counselorId: suggestedCounselorId,
            status: 'awaiting_client',
            message: request.message ?? null,
            proposedAt: request.proposedAt ?? null,
            respondedAt: null,
            declineReason: null,
            sessionId: null,
            origin: 'supervisor',
            reviewedBy: actor.id,
            reviewedAt: nowIso,
            reviewNote: reason,
            // Truy vết đề xuất về đúng lượt gợi ý + phiên bản đánh giá nguồn.
            recommendationRunId: recommendationRunId ?? null,
            intakeVersionId: sourceIntakeVersionId,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
      });

      // Yêu cầu chuyển sang `declined` → client không được thấy counselor này
      // nữa trong danh sách gợi ý (§6.2). Xoá cache ranking tương ứng.
      await invalidateMatchCache(request.clientId);

      // 2b. Đề xuất đã tạo → audit.
      let suggestion: {
        id: string;
        counselorId: string;
        status: ConnectionStatus;
        recommendationRunId: string | null;
        intakeVersionId: string | null;
      } | null = null;
      if (suggestedCounselorId && suggestionId) {
        suggestion = {
          id: suggestionId,
          counselorId: suggestedCounselorId,
          status: 'awaiting_client',
          recommendationRunId: recommendationRunId ?? null,
          intakeVersionId: sourceIntakeVersionId,
        };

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
            recommendationRunId: recommendationRunId ?? null,
            intakeVersionId: sourceIntakeVersionId,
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
      if (!request) throw AppError.notFound('yêu cầu kết nối');

      const err = assertCanClientAcceptSuggestion(request, actorId);
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      // Đề xuất của giám sát viên có thể đã cũ: tham vấn viên nghỉ việc hoặc
      // mất tư cách sau khi đề xuất. Kiểm tra lại trước khi gán.
      await recheckTherapistForAssignment(request);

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
      const counselorName = (await findUserDisplayIdentity(request.counselorId)) ?? 'Tham vấn viên';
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
      if (!request) throw AppError.notFound('yêu cầu kết nối');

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
      if (!request) throw AppError.notFound('yêu cầu kết nối');

      const err = assertCanRespond(request, actorId, 'accept');
      if (err) throw new AppError(ERROR_CODES.FORBIDDEN, err);

      const nowIso = new Date().toISOString();
      // Tên counselor đưa vào response/alert cho client — phải là biệt danh
      // + mã định danh, không phải tên pháp lý.
      const counselorName = (await findUserDisplayIdentity(request.counselorId)) ?? 'Tham vấn viên';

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
        logger.warn(
          { err, clientId: request.clientId, counselorId: request.counselorId },
          'Accept: getOrCreateThread failed',
        );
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
        description: request.message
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
            // Tên người gọi accept là counselor; tên client dùng cho lịch là
            // biệt danh + mã định danh của chính client đó.
            clientName: (await findUserDisplayIdentity(request.clientId)) ?? 'Bệnh nhân',
            proposedAt: request.proposedAt ? new Date(request.proposedAt) : null,
            horizonDays: 14,
            notes: `AI đề xuất từ yêu cầu kết nối ${id}. Tham vấn viên vui lòng xác nhận hoặc điều chỉnh trước khi gửi thân chủ.`,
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
                ) <
                  60 * 60_000,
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
              ).toLocaleString('vi-VN', {
                timeZone: 'Asia/Ho_Chi_Minh',
              })}. Vui long xac nhan hoac dieu chinh truoc khi gui client.${scheduled.rationale ? `\nLy do: ${scheduled.rationale}` : ''}`,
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
          counselorName: (await findUserDisplayIdentity(updated!.counselorId)) ?? null,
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
      if (!request) throw AppError.notFound('yêu cầu kết nối');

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

      // Tên counselor đưa vào alert cho client — biệt danh + mã định danh.
      const counselorName = (await findUserDisplayIdentity(request.counselorId)) ?? 'Tham vấn viên';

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
          counselorName: (await findUserDisplayIdentity(updated!.counselorId)) ?? null,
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
      if (!request) throw AppError.notFound('yêu cầu kết nối');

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
          counselorName: (await findUserDisplayIdentity(updated!.counselorId)) ?? null,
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
      if (!request) throw AppError.notFound('yêu cầu kết nối');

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
          counselorName: (await findUserDisplayIdentity(updated!.counselorId)) ?? null,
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
    logger.error({ err: heuristicError, llmError }, 'Both LLM and heuristic scheduling failed');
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
