/**
 * Chat REST routes — REST fallback + pagination.
 *
 * ADR-002 §4.3:
 * - GET  /api/v1/chat/threads           — list threads
 * - GET  /api/v1/chat/threads/:id      — get thread
 * - GET  /api/v1/chat/threads/:id/messages — paginated history
 * - POST /api/v1/chat/threads           — create thread (client only)
 * - POST /api/v1/chat/threads/supervision — create supervision thread
 * - POST /api/v1/chat/threads/:id/read   — mark read
 * - POST /api/v1/chat/threads/:id/archive — archive thread
 *
 * Real-time: socket.io (chatSocket.ts).
 * REST chi dung cho initial load + fallback.
 */
import { Router } from 'express';
import { chatVoiceRouter } from './chatVoice.routes.js';
import { logger } from '../../../core/logger/logger.js';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { type Db } from '../../../database/db.js';
import {
  users,
  enrollments,
  sessionRooms,
  sessionRecordings,
  chatThreads,
} from '../../../database/drizzle/schema.js';
import {
  dedupeRecordingsByCallId,
  RECORDING_MESSAGE_ID_PREFIX,
} from '../domain/recordingTimeline.js';
import { LearningRoomService } from '../../session-room/application/learningRoomService.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { decodeCursor } from '../../../core/http/cursor.js';
import { CHAT_CURSOR_SCOPE } from '../domain/chatService.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import {
  ChatService,
  type ChatMessageRecord,
  type ChatThreadRecord,
  type ChatThreadWithNames,
  type ChatViewerRole,
} from '../domain/chatService.js';
import { resolveThreadAccess } from '../domain/chatSupervision.js';
import { getPresence } from '../infrastructure/presenceStore.js';
import {
  addSystemEvent,
  getSystemEvents,
  type ChatSystemEventRecord,
} from '../domain/systemEventsStore.js';
import { IntakeService } from '../../intake/application/IntakeService.js';
import { resolveSupervisorForClient } from '../application/supervisorResolver.js';
import { MessageKeyService, type StoredWrap } from '../../crypto/application/messageKeyService.js';
const THREAD_MEMBER = roleGuard('client', 'therapist', 'supervisor', 'admin');

const threadIdParam = z.object({
  id: z.string().min(1).max(64),
});

const messageIdParam = z.object({
  id: z.string().min(1).max(64),
});

const createThreadSchema = z.object({
  counselorId: z.string().min(1).max(64).optional(),
  clientId: z.string().min(1).max(64).optional(),
});

/**
 * Body của `POST /threads/supervision`.
 *
 * Client không chọn supervisor; nhân viên chỉ truyền clientId để mở thread
 * trong phạm vi client được phân công.
 */
const createSupervisionThreadSchema = z.object({
  clientId: z.string().min(1).max(64).optional(),
});

const messagesQuery = z.object({
  cursor: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/**
 * Query của `GET /chat/threads` — cursor pagination (keyset).
 *
 * Cursor hỏng → `decodeCursor` trả `null` → coi như lấy trang đầu, không
 * ném lỗi 400.
 */
const threadsQuery = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function createChatRouter(db: Db): Router {
  const router = Router();
  router.use(chatVoiceRouter(db));
  const chatService = new ChatService(db);
  /** Quản lý wrap CK (multi-recipient E2E) — chỉ trả wrap của chính người gọi. */
  const messageKeys = new MessageKeyService(db);
  /** Chỉ đọc intake của chính mình — dùng để chặn client chưa làm đánh giá. */
  const ownIntakeService = new IntakeService(db, { mode: 'own' });

  /**
   * GET /api/v1/chat/threads
   * List threads cua user hien tai (cursor pagination).
   */
  router.get(
    '/threads',
    requireAuth,
    validate({ query: threadsQuery }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const role = req.user!.role as ChatViewerRole;
      const q = (req as unknown as { validatedQuery: z.infer<typeof threadsQuery> }).validatedQuery;

      const page = await chatService.listThreads(
        userId,
        role,
        decodeCursor(q.cursor, CHAT_CURSOR_SCOPE),
        q.limit,
      );
      // Tong unread phai tinh rieng — khi co cursor, `threads` chi chua 1 trang.
      const totalUnread = await chatService.countUnread(userId, role);
      const named = await chatService.withParticipantNames(page.threads);

      res.json({
        threads: named.map((t) => serializeThreadFor(t, userId, role)),
        totalUnread,
        nextCursor: page.nextCursor,
      });
    }),
  );

  /**
   * GET /api/v1/chat/threads/:id
   * Lay chi tiet thread (cho sidebar click).
   */
  router.get(
    '/threads/:id',
    requireAuth,
    THREAD_MEMBER,
    validate({ params: threadIdParam }),
    asyncHandler(async (req, res) => {
      const { id: userId, role } = req.user!;
      const { id } = req.params as z.infer<typeof threadIdParam>;

      const { thread } = await chatService.assertCanRead(id, userId, role);
      const [named] = await chatService.withParticipantNames([thread]);
      const isLearning = await chatService.isLearningThread(id);
      res.json({
        thread: {
          ...serializeThreadFor(named!, userId, role),
          ...(isLearning ? { encryptionMode: 'plaintext' } : {}),
        },
      });
    }),
  );

  /**
   * POST /api/v1/chat/threads
   * Tao thread moi (client only).
   * Counselor chi doc, khong tao thread.
   *
   * 422 neu client chua co assigned_counselor_id.
   */
  router.post(
    '/threads',
    requireAuth,
    roleGuard('client', 'therapist'),
    validate({ body: createThreadSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createThreadSchema>;
      const therapist = req.user!.role === 'therapist';
      const clientId = therapist ? body.clientId : req.user!.id;
      const counselorId = therapist ? req.user!.id : body.counselorId;
      if (!clientId) throw AppError.validation({}, 'Vui lòng chọn thân chủ.');
      if (therapist) {
        const [enrollment] = await db
          .select({ id: enrollments.id })
          .from(enrollments)
          .where(
            and(
              eq(enrollments.clientId, clientId),
              eq(enrollments.counselorId, req.user!.id),
              eq(enrollments.status, 'active'),
              isNull(enrollments.deletedAt),
            ),
          );
        if (!enrollment)
          throw AppError.forbidden('Bạn không phụ trách chương trình đang học của thân chủ này.');
      }

      // 422 neu chua duoc assign (client co the gap counselor chua assign)
      if (!counselorId) {
        throw new AppError(
          ERROR_CODES.VALIDATION_ERROR,
          'Thân chủ chưa được phân công tham vấn viên',
        );
      }

      const thread = await chatService.getOrCreateThread(clientId, counselorId);
      const [named] = await chatService.withParticipantNames([thread]);
      res.status(201).json({
        thread: serializeThreadFor(named!, req.user!.id, therapist ? 'therapist' : 'client'),
      });
    }),
  );

  /**
   * POST /api/v1/chat/threads/supervision
   * Mo (hoac lay lai) thread GIAM SAT giua client va supervisor.
   *
   * ## Ai duoc goi
   *
   * - `client` — mo thread giam sat cua CHINH minh. Server tu chon supervisor
   *   phu trách. Client CHUA hoan tat danh gia ban dau -> 422 (supervisor can
   *   ho so de duyet bac si; khong co ho so thi chat giam sat vo nghia).
   * - `supervisor` — mo thread giam sat voi client minh dang duyet.
   *
   * ## Vì sao client KHÔNG tự chọn supervisor
   *
   * Nếu client tự chọn được giám sát viên thì bước duyệt mất hết nghĩa — ai
   * cũng duyệt được cho mình. Server chọn supervisor theo quan hệ
   * `supervisor_counselor` (supervisor phụ trách các bác sĩ trong danh sách).
   */
  router.post(
    '/threads/supervision',
    requireAuth,
    roleGuard('client', 'supervisor', 'admin'),
    validate({ body: createSupervisionThreadSchema }),
    asyncHandler(async (req, res) => {
      const actor = req.user!;
      const body = req.body as z.infer<typeof createSupervisionThreadSchema>;

      let clientId: string;
      let supervisorId: string;

      if (actor.role === 'client') {
        clientId = actor.id;
        // Client chua lam danh gia -> chua du dieu kien mo kenh giam sat.
        const completed = await ownIntakeService.hasCompleted(clientId);
        if (!completed) {
          throw new AppError(
            ERROR_CODES.VALIDATION_ERROR,
            'Bạn cần hoàn tất đánh giá ban đầu trước khi trao đổi với giám sát viên',
          );
        }
        const resolved = await resolveSupervisorForClient(db, clientId);
        if (!resolved) {
          throw new AppError(
            ERROR_CODES.CONFLICT,
            'Hiện chưa có giám sát viên phụ trách. Vui lòng thử lại sau hoặc liên hệ tổ đường dây nóng.',
          );
        }
        supervisorId = resolved;
      } else {
        // Supervisor/admin được chủ động nhắn với BẤT KỲ client nào — không
        // giới hạn theo phân công. Chỉ cần client tồn tại và đúng role.
        clientId = body.clientId ?? '';
        supervisorId = actor.id;
        if (!clientId) {
          throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Thiếu clientId để mở thread giám sát');
        }
        const target = await db
          .select({ role: users.role })
          .top(1)
          .from(users)
          .where(and(eq(users.id, clientId), isNull(users.deletedAt)));
        if (target[0]?.role !== 'client') {
          throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy bệnh nhân');
        }
      }

      const thread = await chatService.getOrCreateSupervisionThread(clientId, supervisorId);
      const [named] = await chatService.withParticipantNames([thread]);
      res.status(201).json({ thread: serializeThreadFor(named!, actor.id, actor.role) });
    }),
  );

  /**
   * GET /api/v1/chat/threads/:id/messages
   * Paginated message history (cursor-based).
   *
   * Mỗi tin nhắn mã hoá đi kèm `wrap` CỦA CHÍNH NGƯỜI GỌI (nếu có) để FE
   * giải mã được ngay — không cần gọi thêm 1 request/tin nhắn.
   */
  router.get(
    '/threads/:id/messages',
    requireAuth,
    THREAD_MEMBER,
    validate({ params: threadIdParam, query: messagesQuery }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const { id } = req.params as z.infer<typeof threadIdParam>;
      const queryRaw = req.query as unknown as z.infer<typeof messagesQuery>;
      const cursor = queryRaw.cursor;
      const limit = queryRaw.limit;

      const result = await chatService.getMessages(id, userId, cursor, limit, req.user!.role);

      // Wrap của riêng người gọi (1 query cho cả trang) → chỉ người nhận
      // hợp lệ mới thấy.
      const wrapsByMessageId = await messageKeys.getWrapsForCaller(
        result.messages.map((m) => m.id),
        userId,
      );

      // Đọc qua lớp escrow (supervisor không phải thành viên thread) → ghi
      // audit `chat_escrow_read` cho từng tin nhắn.
      await messageKeys.auditEscrowReads(
        [...wrapsByMessageId.keys()],
        userId,
        req.user!.role ?? '',
      );

      const [room] = await db
        .select({
          id: sessionRooms.id,
          therapySessionId: sessionRooms.therapySessionId,
        })
        .from(sessionRooms)
        .where(eq(sessionRooms.chatThreadId, id));
      const recordingMessages = [];
      let recordingRooms = room ? [room] : [];
      if (!room) {
        const { thread } = await chatService.assertCanRead(id, userId, req.user!.role);
        if (thread.kind === 'care' && thread.counselorId) {
          recordingRooms = await db
            .select({
              id: sessionRooms.id,
              therapySessionId: sessionRooms.therapySessionId,
            })
            .from(sessionRooms)
            .innerJoin(chatThreads, eq(chatThreads.id, sessionRooms.chatThreadId))
            .where(
              and(
                eq(chatThreads.clientId, thread.clientId),
                eq(chatThreads.counselorId, thread.counselorId),
                isNull(chatThreads.deletedAt),
              ),
            );
        }
      }
      for (const room of recordingRooms) {
        await new LearningRoomService(db).appointment(room.therapySessionId, req.user!);
        const recordings = await db
          .select({
            id: sessionRecordings.id,
            callId: sessionRecordings.callId,
            durationSeconds: sessionRecordings.durationSeconds,
            mime: sessionRecordings.mime,
            createdAt: sessionRecordings.createdAt,
          })
          .from(sessionRecordings)
          .where(eq(sessionRecordings.roomId, room.id));
        for (const recording of dedupeRecordingsByCallId(recordings)) {
          recordingMessages.push({
            id: `${RECORDING_MESSAGE_ID_PREFIX}${recording.id}`,
            threadId: id,
            senderId: 'system',
            senderRole: 'system',
            kind: 'call-recording',
            body: 'Bản ghi cuộc gọi',
            createdAt: recording.createdAt,
            recording: {
              id: recording.id,
              sessionId: room.therapySessionId,
              durationSeconds: recording.durationSeconds,
              mime: recording.mime,
            },
          });
        }
      }
      const timeline = [
        ...result.messages.map((m) => serializeMessage(m, wrapsByMessageId.get(m.id))),
        ...recordingMessages,
      ]
        .filter((message) => !cursor || Date.parse(message.createdAt) < Date.parse(cursor))
        .sort(
          (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id),
        );
      const page = timeline.slice(0, limit);
      res.json({
        messages: [...page].reverse(),
        nextCursor:
          timeline.length > limit ? (page.at(-1)?.createdAt ?? null) : (result.nextCursor ?? null),
      });
    }),
  );

  /**
   * GET /api/v1/chat/messages/:id/wraps
   * Wrap CK của tin nhắn dành riêng cho người gọi.
   *
   * ## Bảo mật
   *
   * - CHỈ trả wrap có `recipient_user_id = người gọi`. Không bao giờ trả wrap
   *   của user khác (kể cả admin) → chặn IDOR.
   * - 403 nếu người gọi không có wrap cho tin nhắn này (tức không được phép
   *   đọc nội dung).
   * - Nếu người gọi là supervisor KHÔNG phải thành viên thread → đây là lần
   *   đọc qua lớp escrow ⇒ ghi audit `chat_escrow_read`.
   */
  router.get(
    '/messages/:id/wraps',
    requireAuth,
    THREAD_MEMBER,
    validate({ params: messageIdParam }),
    asyncHandler(async (req, res) => {
      const { id } = req.params as z.infer<typeof messageIdParam>;
      const userId = req.user!.id;
      const role = req.user!.role ?? '';

      const wrap = await messageKeys.readWrapForCaller(id, userId, role);
      res.json({
        wrap: {
          recipientUserId: wrap.recipientUserId,
          recipientPubkeyId: wrap.recipientPubkeyId,
          ephemeralPubkey: wrap.ephemeralPubkey.toString('base64'),
          nonce: wrap.nonce.toString('base64'),
          wrappedKey: wrap.wrappedKey.toString('base64'),
        },
      });
    }),
  );

  /**
   * GET /api/v1/chat/threads/:id/presence
   * Trạng thái online của các thành viên thread (trừ người đang xem).
   */
  router.get(
    '/threads/:id/presence',
    requireAuth,
    THREAD_MEMBER,
    validate({ params: threadIdParam }),
    asyncHandler(async (req, res) => {
      const { id: userId, role } = req.user!;
      const { id } = req.params as z.infer<typeof threadIdParam>;

      const { thread } = await chatService.assertCanRead(id, userId, role);

      // Thành viên thread (bỏ qua null id) — loại trừ người đang xem.
      const peers: { userId: string; role: string; online: boolean; lastSeenAt: string | null }[] =
        [];
      const members: { userId: string; role: string }[] = [
        { userId: thread.clientId, role: 'client' },
      ];
      if (thread.counselorId) members.push({ userId: thread.counselorId, role: 'counselor' });
      if (thread.supervisorId) members.push({ userId: thread.supervisorId, role: 'supervisor' });

      for (const member of members) {
        if (!member.userId || member.userId === userId) continue;
        let snapshot: { online: boolean; lastSeenAt: string | null };
        try {
          snapshot = await getPresence(member.userId);
        } catch (err) {
          logger.warn({ err }, 'Thread presence unavailable; returning offline fallback');
          snapshot = { online: false, lastSeenAt: null };
        }
        peers.push({
          userId: member.userId,
          role: member.role,
          online: snapshot.online,
          lastSeenAt: snapshot.lastSeenAt,
        });
      }

      res.json({ peers });
    }),
  );

  /**
   * POST /api/v1/chat/threads/:id/read
   * Danh dau thread la da doc.
   */
  router.post(
    '/threads/:id/read',
    requireAuth,
    THREAD_MEMBER,
    validate({ params: threadIdParam }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const { id } = req.params as z.infer<typeof threadIdParam>;

      await chatService.markRead(id, userId, req.user!.role);
      res.json({ ok: true });
    }),
  );

  /**
   * POST /api/v1/chat/threads/:id/archive
   * Archive thread (soft-delete).
   * Counselor hoac client deu co the archive.
   */
  router.post(
    '/threads/:id/archive',
    requireAuth,
    THREAD_MEMBER,
    validate({ params: threadIdParam }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const { id } = req.params as z.infer<typeof threadIdParam>;

      await chatService.archiveThread(id, userId);
      res.json({ ok: true });
    }),
  );

  /**
   * POST /api/v1/chat/threads/:id/system-events
   * Ghi 1 system event vào thread (vd: "đã giao chương trình giảng dạy X"). Cả counselor
   * & client đều đọc được qua GET cùng path. Phase 10 dùng cho in-app
   * feedback khi counselor giao bài ngay trong session chat.
   */
  const systemEventSchema = z.object({
    kind: z.enum(['curriculum', 'quiz']),
    title: z.string().min(1).max(255),
    linkTarget: z.string().min(1).max(500).default('/client/curriculum'),
  });
  router.post(
    '/threads/:id/system-events',
    requireAuth,
    THREAD_MEMBER,
    validate({ params: threadIdParam, body: systemEventSchema }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const { id } = req.params as z.infer<typeof threadIdParam>;
      const body = req.body as z.infer<typeof systemEventSchema>;
      await chatService.assertCanMessage(id, userId);
      const event = await addSystemEvent(db, {
        id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        threadId: id,
        kind: body.kind,
        title: body.title,
        linkTarget: body.linkTarget,
        createdAt: new Date().toISOString(),
        createdBy: userId,
      });
      res.status(201).json({ event: serializeSystemEvent(event) });
    }),
  );

  /**
   * GET /api/v1/chat/threads/:id/system-events
   * Trả tất cả system events của 1 thread (cả 2 phía đều thấy).
   */
  router.get(
    '/threads/:id/system-events',
    requireAuth,
    THREAD_MEMBER,
    validate({ params: threadIdParam }),
    asyncHandler(async (req, res) => {
      const userId = req.user!.id;
      const { id } = req.params as z.infer<typeof threadIdParam>;
      await chatService.assertCanRead(id, userId, req.user!.role);
      const events = await getSystemEvents(db, id);
      res.json({ events: events.map(serializeSystemEvent) });
    }),
  );

  return router;
}

// ─── Serializers ─────────────────────────────────────────────────────────────

interface SerializedSystemEvent {
  id: string;
  threadId: string;
  kind: 'curriculum' | 'quiz';
  title: string;
  linkTarget: string;
  createdAt: string;
  createdBy: string;
}

function serializeSystemEvent(e: ChatSystemEventRecord): SerializedSystemEvent {
  return {
    id: e.id,
    threadId: e.threadId,
    kind: e.kind,
    title: e.title,
    linkTarget: e.linkTarget,
    createdAt: e.createdAt,
    createdBy: e.createdBy,
  };
}

interface SerializedThread {
  id: string;
  clientId: string;
  counselorId: string | null;
  /** Chỉ có giá trị với thread `kind='supervision'`. */
  supervisorId: string | null;
  /** `care` (client ↔ bác sĩ) hoặc `supervision` (client ↔ giám sát viên). */
  kind: 'care' | 'supervision';
  clientAlias: string;
  lastMessageAt: string | null;
  clientUnreadCount: number;
  counselorUnreadCount: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Tên hiển thị của các bên trong chat — LUÔN LÀ BIỆT DANH (nickname).
   *
   * Tên pháp lý KHÔNG bao giờ được trả cho hộp chat (mọi vai trò). Khi user
   * chưa đặt biệt danh → `null` và FE fallback sang alias/chức danh.
   */
  clientName: string | null;
  counselorName: string | null;
  supervisorName: string | null;
  /**
   * Ảnh đại diện của từng bên (`users.avatar`) — URL ảnh hoặc spec DiceBear.
   * `clientAvatar` chỉ trả cho nhân viên, cùng quy tắc với `clientName`.
   */
  clientAvatar: string | null;
  counselorAvatar: string | null;
  supervisorAvatar: string | null;
  /** `member` = được gửi tin; `observer` = supervisor/admin chỉ đọc. */
  access: 'member' | 'observer';
  /** Preview tin nhắn cuối (≤ 80 ký tự) — `null` khi thread chưa có tin. */
  lastMessagePreview: string | null;
  /** Vai trò người gửi tin nhắn cuối — FE dùng để prefix "Bạn: ". */
  lastMessageSenderRole: 'client' | 'counselor' | 'supervisor' | null;
}

interface SerializedMessage {
  id: string;
  threadId: string;
  senderId: string;
  senderRole: string;
  body: string | null;
  clientMessageId: string | null;
  readAt: string | null;
  /** Phase 8 (E2E) — null neu message plaintext Phase 7. */
  ciphertext: string | null;
  nonce: string | null;
  signature: string | null;
  senderPubkeyId: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Wrap CK dành riêng cho người gọi (envelope v2) — `null` nếu không có.
   *
   * Chỉ wrap của chính người gọi được trả về — không có đường nào trả wrap
   * của user khác.
   */
  wrap: SerializedWrap | null;
}

interface SerializedWrap {
  recipientUserId: string;
  recipientPubkeyId: string;
  ephemeralPubkey: string;
  nonce: string;
  wrappedKey: string;
}

function serializeThreadFor(
  t: ChatThreadWithNames,
  viewerId: string,
  viewerRole: string,
): SerializedThread {
  const isStaff = viewerRole !== 'client';
  return {
    ...serializeThread(t),
    clientName: isStaff ? t.clientName : null,
    counselorName: t.counselorName,
    supervisorName: t.supervisorName,
    clientAvatar: isStaff ? t.clientAvatar : null,
    counselorAvatar: t.counselorAvatar,
    supervisorAvatar: t.supervisorAvatar,
    access: resolveThreadAccess(t, viewerId, viewerRole) ?? 'observer',
    lastMessagePreview: t.lastMessagePreview,
    lastMessageSenderRole: t.lastMessageSenderRole,
  };
}

function serializeThread(
  t: ChatThreadRecord,
):   Omit<
  SerializedThread,
  | 'clientName'
  | 'counselorName'
  | 'supervisorName'
  | 'clientAvatar'
  | 'counselorAvatar'
  | 'supervisorAvatar'
  | 'access'
  | 'lastMessagePreview'
  | 'lastMessageSenderRole'
> {
  return {
    id: t.id,
    clientId: t.clientId,
    counselorId: t.counselorId,
    supervisorId: t.supervisorId,
    kind: t.kind,
    clientAlias: t.clientAlias,
    lastMessageAt: t.lastMessageAt,
    clientUnreadCount: t.clientUnreadCount,
    counselorUnreadCount: t.counselorUnreadCount,
    archivedAt: t.archivedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

function serializeMessage(m: ChatMessageRecord, wrap?: StoredWrap | null): SerializedMessage {
  return {
    id: m.id,
    threadId: m.threadId,
    senderId: m.senderId,
    senderRole: m.senderRole,
    body: m.body,
    clientMessageId: m.clientMessageId,
    readAt: m.readAt,
    ciphertext: m.ciphertext ? Buffer.from(m.ciphertext).toString('base64') : null,
    nonce: m.nonce ? Buffer.from(m.nonce).toString('base64') : null,
    signature: m.signature ? Buffer.from(m.signature).toString('base64') : null,
    senderPubkeyId: m.senderPubkeyId,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    wrap: wrap
      ? {
          recipientUserId: wrap.recipientUserId,
          recipientPubkeyId: wrap.recipientPubkeyId,
          ephemeralPubkey: wrap.ephemeralPubkey.toString('base64'),
          nonce: wrap.nonce.toString('base64'),
          wrappedKey: wrap.wrappedKey.toString('base64'),
        }
      : null,
  };
}
