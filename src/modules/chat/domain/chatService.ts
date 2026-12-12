/**
 * ChatService — pure domain logic cho chat thread va message.
 *
 * ADR-002 §4.1:
 * - assertCanMessage: kiem tra user la member cua thread.
 * - getOrCreateThread: tao thread khi client chat counselor lan dau.
 * - saveMessage: luu message + cap nhat unread count + last_message_at.
 * - markRead: danh dau da doc + reset unread count.
 * - archiveThread: soft-archive thread khi counselor muon dong.
 */
import { randomBytes } from 'node:crypto';
import { isRoomSuperseded } from '../../session-room/application/roomSupersession.js';
import { resolveRoomWindow } from '../../session-room/domain/roomPolicy.js';
import { and, desc, eq, inArray, isNull, lt, or, sql, sum, type SQL } from 'drizzle-orm';
import { getTableColumns } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import {
  sessionRooms,
  therapySessions,
  chatMessages,
  chatThreads,
  users,
} from '../../../database/drizzle/schema.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';
import {
  cursorCondition,
  datetimeSortKey,
  encodeCursor,
  type CursorPayload,
} from '../../../core/http/cursor.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { rawRows } from '../../../database/drizzle/mssqlResult.js';
import { generateAlias, aliasSeedFor } from './alias.js';
import { buildLastMessagePreview } from './chatPreview.js';
import {
  assertCanMessageInThread,
  assertThreadShape,
  resolveSenderRole,
  resolveThreadAccess,
  resolveUnreadBucket,
  resolveReadBucket,
  type ChatSenderRole,
  type ChatThreadKind,
  type ThreadAccess,
} from './chatSupervision.js';

/** Vai tro nguoi xem danh sach thread (`therapist` di nhanh counselor). */
export type ChatViewerRole = 'client' | 'counselor' | 'therapist' | 'supervisor' | 'admin';

/** Gioi han do dai body message. ADR-002 §F Q5. */
export const MAX_MESSAGE_BODY_LENGTH = 4000;
export const MESSAGE_LENGTH_WARN_THRESHOLD = 2000;

/**
 * MSSQL `NULL` literal — dùng cho cột `varbinary` khi giá trị là NULL.
 *
 * ## Vì sao KHÔNG dùng `null`
 *
 * Driver `node-mssql` suy luận kiểu param từ **giá trị JS**:
 * `null` → `NVarChar` (xem `mssql/lib/shared.js` → `getTypeByValue`).
 *
 * Khi đó MSSQL từ chối implicit conversion:
 *
 * > Implicit conversion from data type nvarchar to varbinary is not allowed.
 *
 * → **Mọi tin nhắn plaintext đều không lưu được** (cột `ciphertext`/`nonce`
 * luôn NULL với bản tin thường).
 *
 * `sql`NULL`` render thành **literal** `NULL` trong SQL → không có param →
 * không có vấn đề implicit conversion. Tương đương `undefined` (Drizzle
 * sẽ emit `default` → NULL) nhưng **tường minh hơn**: đọc code thấy ngay
 * ý định "ghi NULL", không phải "quên truyền field".
 */
const MSSQL_NULL = sql`NULL`;

/**
 * Scope của cursor `GET /chat/threads` — cursor của endpoint khác bị từ chối.
 */
export const CHAT_CURSOR_SCOPE = 'chat/threads';

/**
 * Vai tro nguoi gui trong thread.
 *
 * Re-export tu `chatSupervision.ts` — nguon suy luat duy nhat, tranh 2 noi
 * khai bao 2 tap gia tri khac nhau (da tung gay loi enum).
 */
export type { ChatSenderRole };

/** Thread chat — shape tương đương entity `ChatThread` cũ. */
export interface ChatThreadRecord {
  id: string;
  encryptionMode?: 'plaintext';
  clientId: string;
  counselorId: string | null;
  /** NULL với thread `care`. Có giá trị với thread `supervision`. */
  supervisorId: string | null;
  /** `care` (client ↔ bác sĩ) hoặc `supervision` (client ↔ giám sát viên). */
  kind: ChatThreadKind;
  clientAlias: string;
  lastMessageAt: string | null;
  clientUnreadCount: number;
  counselorUnreadCount: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Thread kèm tên thật của các bên — chỉ trả cho nhân viên (xem route). */
export interface ChatThreadWithNames extends ChatThreadRecord {
  clientName: string | null;
  counselorName: string | null;
  supervisorName: string | null;
  /**
   * Ảnh đại diện của từng bên — chính là cột `users.avatar` (URL ảnh, spec
   * DiceBear, hoặc `null`). FE hiển thị avatar thay cho chữ cái đầu khi có.
   *
   * `clientAvatar` chỉ trả cho nhân viên (giống `clientName`): khách hàng
   * không cần thấy avatar của chính mình trong danh sách thread.
   */
  clientAvatar: string | null;
  counselorAvatar: string | null;
  supervisorAvatar: string | null;
  /**
   * Preview tin nhắn cuối (tối đa 80 ký tự) — `null` khi thread chưa có tin.
   *
   * Additive field: FE dùng để hiển thị dòng preview trong hộp thư.
   */
  lastMessagePreview: string | null;
  /** Vai trò người gửi tin nhắn cuối — để FE biết có prefix "Bạn: " hay không. */
  lastMessageSenderRole: ChatSenderRole | null;
}

/** Message chat — shape tương đương entity `ChatMessage` cũ. */
export interface ChatMessageRecord {
  id: string;
  threadId: string;
  senderId: string;
  senderRole: ChatSenderRole;
  body: string | null;
  clientMessageId: string | null;
  readAt: string | null;
  ciphertext: Buffer | null;
  nonce: Buffer | null;
  senderPubkeyId: string | null;
  /** Chu ky Ed25519 64 bytes cua nguoi gui — NULL voi tin nhan plaintext. */
  signature: Buffer | null;
  createdAt: string;
  updatedAt: string;
}

export class ChatService {
  private readonly db: Db;
  private readonly audit: AuditService;

  constructor(db: Db) {
    this.db = db;
    this.audit = new AuditService(db);
  }

  /**
   * Lay hoac tao thread cho cap (client, counselor).
   *
   * - Thread da ton tai -> tra ve.
   * - Thread chua ton tai -> tao moi voi alias deterministic.
   * - 1 active thread per (client, counselor) pair (unique index).
   *
   * @throws AppError(409) neu thread cu da bi archive ma chua tao moi.
   *         Caller nen xu ly: goi reassign flow truoc.
   */
  async getOrCreateThread(clientId: string, counselorId: string): Promise<ChatThreadRecord> {
    // Tim active thread (deleted_at IS NULL)
    const existing = await this.findActiveThread(clientId, counselorId);
    if (existing) return existing;

    const id = `ct-${Date.now()}-${randomHex(6)}`;
    const now = new Date().toISOString();
    const clientAlias = generateAlias(aliasSeedFor(clientId, counselorId));

    await this.db.insert(chatThreads).values({
      id,
      clientId,
      counselorId,
      supervisorId: null,
      kind: 'care',
      clientAlias,
      lastMessageAt: null,
      clientUnreadCount: 0,
      counselorUnreadCount: 0,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const thread = await this.findThreadById(id);
    if (!thread) {
      throw new AppError(ERROR_CODES.INTERNAL_ERROR, 'Không tạo được cuộc trò chuyện');
    }

    await this.audit.record({
      actorId: clientId,
      action: 'chat_thread_created',
      entity: 'chat_thread',
      entityId: thread.id,
      metadata: { counselorId, alias: thread.clientAlias, kind: 'care' },
    });

    return thread;
  }

  /**
   * Lay hoac tao thread GIAM SAT cho cap (client, supervisor).
   *
   * Thread giám sát mở được TRƯỚC khi client có bác sĩ — đó là mục đích của
   * nó: client nói chuyện với giám sát viên, giám sát viên nắm tình trạng rồi
   * mới duyệt bác sĩ (Phase D).
   *
   * Khác với thread chăm sóc:
   *  - `counselor_id` = NULL, `supervisor_id` = supervisorId.
   *  - `kind` = 'supervision'.
   *  - Alias seed tách riêng (`supervisor:` thay vì `counselor:`) để cùng 1
   *    client-supervisor không đụng alias với cặp client-counselor.
   */
  async getOrCreateSupervisionThread(
    clientId: string,
    supervisorId: string,
  ): Promise<ChatThreadRecord> {
    const shapeError = assertThreadShape({
      kind: 'supervision',
      clientId,
      counselorId: null,
      supervisorId,
    });
    if (shapeError) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, shapeError);
    }

    const existing = await this.findActiveSupervisionThread(clientId, supervisorId);
    if (existing) return existing;

    const id = `ct-${Date.now()}-${randomHex(6)}`;
    const now = new Date().toISOString();
    const clientAlias = generateAlias(aliasSeedFor(clientId, supervisorId, 'supervisor'));

    await this.db.insert(chatThreads).values({
      id,
      clientId,
      counselorId: null,
      supervisorId,
      kind: 'supervision',
      clientAlias,
      lastMessageAt: null,
      clientUnreadCount: 0,
      counselorUnreadCount: 0,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const thread = await this.findThreadById(id);
    if (!thread) {
      throw new AppError(ERROR_CODES.INTERNAL_ERROR, 'Không tạo được cuộc trò chuyện giám sát');
    }

    await this.audit.record({
      actorId: clientId,
      action: 'chat_thread_created',
      entity: 'chat_thread',
      entityId: thread.id,
      metadata: { supervisorId, alias: thread.clientAlias, kind: 'supervision' },
    });

    return thread;
  }

  /**
   * Kiem tra user la member cua thread.
   * Dung cho WS va REST endpoint.
   *
   * Nhanh 3 phia: client, counselor, supervisor. Thread `supervision` khong co
   * counselor nen chi client + supervisor la member.
   *
   * @throws AppError(NOT_FOUND) neu thread khong ton tai.
   * @throws AppError(FORBIDDEN) neu user khong phai member.
   */
  async assertCanMessage(threadId: string, userId: string): Promise<ChatThreadRecord> {
    const thread = await this.findThreadById(threadId);
    if (!thread) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Thread không tồn tại');
    }
    const err = assertCanMessageInThread(thread, userId);
    if (err) {
      throw new AppError(ERROR_CODES.FORBIDDEN, err);
    }
    const [room] = await this.db
      .select()
      .from(sessionRooms)
      .where(eq(sessionRooms.chatThreadId, threadId));
    if (room) {
      const [session] = await this.db
        .select()
        .from(therapySessions)
        .where(eq(therapySessions.id, room.therapySessionId));
      if (
        !session ||
        session.deletedAt ||
        !resolveRoomWindow(session, new Date(), !!room.closedAt).canInteract ||
        (await isRoomSuperseded(this.db, session))
      ) {
        throw AppError.forbidden('Phòng phiên chỉ cho phép tương tác trong thời gian lịch hẹn.');
      }
    }
    return room ? { ...thread, encryptionMode: 'plaintext' } : thread;
  }

  async isLearningThread(threadId: string): Promise<boolean> {
    const [room] = await this.db
      .select({ id: sessionRooms.id })
      .from(sessionRooms)
      .where(eq(sessionRooms.chatThreadId, threadId));
    return !!room;
  }

  /**
   * Kiem tra quyen DOC thread: thanh vien hoac supervisor/admin quan sat.
   *
   * Khac `assertCanMessage` (chi thanh vien): supervisor can doc hoi thoai
   * client <-> bac si de giam sat chat luong tri lieu, nhung KHONG duoc gui
   * tin vao thread cua nguoi khac.
   */
  async assertCanRead(
    threadId: string,
    userId: string,
    role: string | undefined,
  ): Promise<{ thread: ChatThreadRecord; access: ThreadAccess }> {
    const thread = await this.findThreadById(threadId);
    if (!thread) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Thread không tồn tại');
    }
    const access = resolveThreadAccess(thread, userId, role);
    if (!access) {
      throw new AppError(ERROR_CODES.FORBIDDEN, 'Bạn không phải thành viên của thread này');
    }
    if (access === 'observer') {
      await this.audit.record({
        actorId: userId,
        action: 'chat_thread_observed',
        entity: 'chat_thread',
        entityId: thread.id,
        metadata: { role, kind: thread.kind },
      });
    }
    return { thread, access };
  }

  /**
   * Gan ten that (client / bac si / giam sat vien) vao thread.
   *
   * ## QUY TAC HIEN THI TEN TRONG CHAT
   *
   * Trong hộp chat KHONG bao giờ hiển thị tên phap lý:
   *  - `clientName` = bien danh (nickname) cua client, fallback `null`.
   *  - `counselorName` = bien danh cua bac si, fallback `null`.
   *  - `supervisorName` = bien danh cua giam sat vien, fallback `null`.
   *
   * FE tu quyet dinh fallback theo vai tro (alias / chuc danh) — xem
   * `features/chat/domain/threadParticipants.js`.
   *
   * Query rieng bang `IN (...)` thay vi join — driver MSSQL cua Drizzle 1.0 RC
   * khong cho `.top()` sau join, ma `listThreads` can `.top()` de phan trang.
   */
  async withParticipantNames(threads: ChatThreadRecord[]): Promise<ChatThreadWithNames[]> {
    const ids = new Set<string>();
    for (const t of threads) {
      ids.add(t.clientId);
      if (t.counselorId) ids.add(t.counselorId);
      if (t.supervisorId) ids.add(t.supervisorId);
    }
    const nameById = new Map<string, string>();
    const avatarById = new Map<string, string>();
    if (ids.size > 0) {
      const rows = await this.db
        .select({
          id: users.id,
          nickname: users.nickname,
          uniqueCode: users.uniqueCode,
          avatar: users.avatar,
        })
        .from(users)
        .where(inArray(users.id, [...ids]));
      for (const r of rows) {
        // Chat chi dung `Bien danh (@ma)` — tên phap ly KHONG duoc lo ra.
        // Ma dinh danh phan biet hai nguoi cung bien danh.
        nameById.set(r.id, formatDisplayIdentity(r.nickname, r.uniqueCode));
        // Avatar là dữ liệu công khai theo thiết kế (khách hàng thấy ảnh bác
        // sĩ) — trả kèm để FE vẽ ảnh thay cho chữ cái đầu.
        if (r.avatar) avatarById.set(r.id, r.avatar);
      }
    }

    // Preview tin nhắn cuoi — 1 query cho TAT CA thread ids (khong N+1).
    const previews = await this.lastMessagePreviews(threads.map((t) => t.id));

    return threads.map((t) => {
      const preview = previews.get(t.id);
      // Nickname rỗng → `null` để FE fallback sang alias/chức danh.
      const clientName = nameById.get(t.clientId) || null;
      const counselorName = t.counselorId ? nameById.get(t.counselorId) || null : null;
      const supervisorName = t.supervisorId ? nameById.get(t.supervisorId) || null : null;
      return {
        ...t,
        clientName,
        counselorName,
        supervisorName,
        clientAvatar: avatarById.get(t.clientId) ?? null,
        counselorAvatar: t.counselorId ? avatarById.get(t.counselorId) ?? null : null,
        supervisorAvatar: t.supervisorId ? avatarById.get(t.supervisorId) ?? null : null,
        lastMessagePreview: preview?.preview ?? null,
        lastMessageSenderRole: preview?.senderRole ?? null,
      };
    });
  }

  /**
   * Preview tin nhan cuoi cho nhieu thread — 1 query duy nhat.
   *
   * Dung `ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY created_at DESC)`
   * de lay tin moi nhat cua moi thread trong 1 lan quet bang.
   *
   * @param threadIds
   * @returns Map<threadId, { preview: string|null, senderRole: ChatSenderRole|null }>
   */
  private async lastMessagePreviews(
    threadIds: string[],
  ): Promise<Map<string, { preview: string | null; senderRole: ChatSenderRole | null }>> {
    const resultMap = new Map<
      string,
      { preview: string | null; senderRole: ChatSenderRole | null }
    >();
    if (threadIds.length === 0) return resultMap;

    const ids = threadIds.map((id) => sql`${id}`);
    const result = await this.db.execute(sql`
      SELECT thread_id, body, ciphertext, sender_role
      FROM (
        SELECT
          thread_id,
          body,
          ciphertext,
          sender_role,
          ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY created_at DESC, id DESC) AS rn
        FROM chat_messages
        WHERE deleted_at IS NULL AND thread_id IN (${sql.join(ids, sql`, `)})
      ) ranked
      WHERE rn = 1
    `);

    for (const row of rawRows<{
      thread_id: string;
      body: string | null;
      ciphertext: Buffer | null;
      sender_role: string;
    }>(result)) {
      resultMap.set(row.thread_id, {
        preview: buildLastMessagePreview({ body: row.body, ciphertext: row.ciphertext }),
        senderRole: (row.sender_role as ChatSenderRole) ?? null,
      });
    }
    return resultMap;
  }

  /**
   * Luu message moi + cap nhat unread count cua nguoi nhan + last_message_at.
   *
   * @param thread Thread da duoc assertCanMessage roi.
   * @param senderId User gui message.
   * @param body Plaintext body (Phase 7).
   * @param clientMessageId UUID tu FE cho idempotency.
   */
  async saveMessage(
    thread: ChatThreadRecord,
    senderId: string,
    body: string,
    clientMessageId?: string,
  ): Promise<ChatMessageRecord> {
    const senderRole = resolveSenderRole(thread, senderId);
    if (senderRole === null) {
      throw new AppError(ERROR_CODES.FORBIDDEN, 'Bạn không phải thành viên của thread này');
    }

    const id = `cm-${Date.now()}-${randomHex(6)}`;
    const now = new Date().toISOString();

    await this.db.insert(chatMessages).values({
      id,
      threadId: thread.id,
      senderId,
      senderRole,
      body: body.slice(0, MAX_MESSAGE_BODY_LENGTH),
      clientMessageId: clientMessageId ?? null,
      readAt: null,
      // `ciphertext`/`nonce` la `varbinary` — phai la NULL literal, KHONG phai
      // `null` (driver se suy luan NVARCHAR -> MSSQL fail implicit conversion).
      // Xem `MSSQL_NULL` o tren.
      ciphertext: MSSQL_NULL,
      nonce: MSSQL_NULL,
      senderPubkeyId: null,
      signature: MSSQL_NULL,
      createdAt: now,
      updatedAt: now,
    });

    // Cap nhat unread count cua phia nhan (nguoi gui khong tang)
    await this.bumpUnreadCount(thread.id, senderId);
    // Cap nhat last_message_at
    await this.touchLastMessage(thread.id);

    await this.audit.record({
      actorId: senderId,
      action: 'chat_message_sent',
      entity: 'chat_message',
      entityId: id,
      metadata: {
        threadId: thread.id,
        role: senderRole,
        bodyLength: body.length,
        encrypted: false,
      },
    });

    return {
      id,
      threadId: thread.id,
      senderId,
      senderRole,
      body: body.slice(0, MAX_MESSAGE_BODY_LENGTH),
      clientMessageId: clientMessageId ?? null,
      readAt: null,
      ciphertext: null,
      nonce: null,
      senderPubkeyId: null,
      signature: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Phase 8: luu message da ma hoa (ciphertext + nonce + sender pubkey).
   * BE KHONG co plaintext body — chi luu ciphertext. plaintext chi ton tai o client.
   *
   * @param envelope.ciphertext XChaCha20-Poly1305 ciphertext (max 8000 bytes)
   * @param envelope.nonce 24 bytes
   * @param envelope.senderPubkeyId ID cua key row ma sender su dung
   * @param envelope.signature Chu ky Ed25519 64 bytes cua sender
   */
  async saveEncryptedMessage(
    thread: ChatThreadRecord,
    senderId: string,
    envelope: {
      ciphertext: Buffer;
      nonce: Buffer;
      senderPubkeyId: string;
      signature: Buffer;
    },
    clientMessageId?: string,
  ): Promise<ChatMessageRecord> {
    if (envelope.ciphertext.length > 8000) {
      throw new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, 'Nội dung mã hóa vượt quá 8000 byte');
    }
    if (envelope.nonce.length !== 24) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Mã ngẫu nhiên phải có đúng 24 byte');
    }
    if (envelope.signature.length !== 64) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Chữ ký phải có đúng 64 byte');
    }

    const senderRole = resolveSenderRole(thread, senderId);
    if (senderRole === null) {
      throw new AppError(ERROR_CODES.FORBIDDEN, 'Bạn không phải thành viên của thread này');
    }

    const id = `cm-${Date.now()}-${randomHex(6)}`;
    const now = new Date().toISOString();

    await this.db.insert(chatMessages).values({
      id,
      threadId: thread.id,
      senderId,
      senderRole,
      // body = NULL Phase 8: server khong luu plaintext
      body: null,
      clientMessageId: clientMessageId ?? null,
      readAt: null,
      ciphertext: envelope.ciphertext,
      nonce: envelope.nonce,
      senderPubkeyId: envelope.senderPubkeyId,
      signature: envelope.signature,
      createdAt: now,
      updatedAt: now,
    });

    await this.bumpUnreadCount(thread.id, senderId);
    await this.touchLastMessage(thread.id);

    await this.audit.record({
      actorId: senderId,
      action: 'chat_message_sent',
      entity: 'chat_message',
      entityId: id,
      metadata: {
        threadId: thread.id,
        role: senderRole,
        encrypted: true,
        // KHONG log ciphertext length (co the correlate voi message cu the).
      },
    });

    return {
      id,
      threadId: thread.id,
      senderId,
      senderRole,
      body: null,
      clientMessageId: clientMessageId ?? null,
      readAt: null,
      ciphertext: envelope.ciphertext,
      nonce: envelope.nonce,
      senderPubkeyId: envelope.senderPubkeyId,
      signature: envelope.signature,
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Danh dau thread la da doc boi user.
   * - Reset unread count ve 0.
   * - Set read_at cho cac message chua doc.
   *
   * @returns ISO string — thoi diem da doc, de FE bo tick "da xem" ngay.
   */
  async markRead(threadId: string, userId: string, role?: string): Promise<string> {
    const thread = await this.findThreadById(threadId);
    if (!thread) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Thread không tồn tại');
    }
    const access = resolveThreadAccess(thread, userId, role);
    if (!access) {
      throw new AppError(ERROR_CODES.FORBIDDEN, 'Bạn không phải thành viên của thread này');
    }
    const now = new Date().toISOString();

    // Nguoi quan sat doc KHONG duoc danh dau "da doc" thay thanh vien that.
    if (access === 'observer') return now;

    // Reset unread count cua phia doc — dung bucket THEO VAI TRO NGUOI DOC.
    // Bug cu: `resolveUnreadBucket` tra 'client' cho moi reader khac client →
    // supervisor doc lai xoá counter cua client va KHONG bao gio xoá
    // `counselor_unread_count` → badge cua bac si ket.
    const bucket = resolveReadBucket(thread, userId);
    if (bucket === 'client') {
      await this.db
        .update(chatThreads)
        .set({ clientUnreadCount: 0 })
        .where(eq(chatThreads.id, thread.id));
    } else if (bucket === 'counselor') {
      await this.db
        .update(chatThreads)
        .set({ counselorUnreadCount: 0 })
        .where(eq(chatThreads.id, thread.id));
    }

    // Danh dau cac message chua doc cua nguoi gui
    await this.db
      .update(chatMessages)
      .set({ readAt: now })
      .where(
        and(
          eq(chatMessages.threadId, threadId),
          sql`${chatMessages.senderId} <> ${userId}`,
          isNull(chatMessages.readAt),
          isNull(chatMessages.deletedAt),
        ),
      );

    return now;
  }

  /**
   * Archive thread (soft-delete).
   * Dung khi counselor muon dong thread hoac khi reassign (ADR-002 §3.3 Q3).
   */
  async archiveThread(threadId: string, userId: string): Promise<void> {
    const thread = await this.assertCanMessage(threadId, userId);
    const now = new Date().toISOString();
    await this.db
      .update(chatThreads)
      .set({ archivedAt: now, deletedAt: now, updatedAt: now })
      .where(eq(chatThreads.id, thread.id));

    await this.audit.record({
      actorId: userId,
      action: 'chat_thread_archived',
      entity: 'chat_thread',
      entityId: thread.id,
      metadata: { archivedBy: userId },
    });
  }

  /**
   * Đếm tổng số tin chưa đọc của user (bất kể phân trang).
   *
   * Tách khỏi `listThreads` vì khi có cursor, `threads` chỉ chứa 1 trang →
   * tính `totalUnread` từ đó sẽ báo sai (thiếu unread ở các trang sau).
   */
  async countUnread(userId: string, role: ChatViewerRole): Promise<number> {
    // Unread chi tinh tren thread ma user la thanh vien — thread quan sat
    // khong co unread cua supervisor.
    const condition =
      role === 'client'
        ? eq(chatThreads.clientId, userId)
        : role === 'supervisor' || role === 'admin'
          ? eq(chatThreads.supervisorId, userId)
          : eq(chatThreads.counselorId, userId);

    const unreadColumn =
      role === 'client' ? chatThreads.clientUnreadCount : chatThreads.counselorUnreadCount;

    const rows = await this.db
      .select({ total: sum(unreadColumn) })
      .from(chatThreads)
      .where(
        and(
          condition,
          isNull(chatThreads.deletedAt),
          sql`NOT EXISTS (SELECT 1 FROM ${sessionRooms} WHERE ${sessionRooms.chatThreadId} = ${chatThreads.id})`,
        ),
      );

    return Number(rows[0]?.total ?? 0);
  }

  /**
   * Lay thread list cua user (cursor pagination).
   *
   * `role` quyết định phía nhìn:
   *  - `client` → thread có `client_id = userId` (cả chăm sóc lẫn giám sát).
   *  - `counselor` → thread có `counselor_id = userId` (chỉ thread chăm sóc).
   *  - `supervisor` → thread giám sát của mình + MỌI thread chăm sóc
   *    (client ↔ bác sĩ) để quan sát.
   *  - `admin` → mọi thread.
   *
   * Sort theo `last_message_at` (DESC) + tie-breaker `id`. Cursor chứa
   * `{ value: lastMessageAt, id }` — xem `core/http/cursor.ts`.
   */
  async listThreads(
    userId: string,
    role: ChatViewerRole,
    cursor?: CursorPayload | null,
    limit = 50,
  ): Promise<{ threads: ChatThreadRecord[]; nextCursor: string | null }> {
    const conditions: SQL[] = [
      isNull(chatThreads.deletedAt),
      sql`NOT EXISTS (SELECT 1 FROM ${sessionRooms} WHERE ${sessionRooms.chatThreadId} = ${chatThreads.id})`,
    ];
    if (role === 'client') {
      conditions.push(eq(chatThreads.clientId, userId));
    } else if (role === 'supervisor') {
      conditions.push(
        or(eq(chatThreads.supervisorId, userId), eq(chatThreads.kind, 'care')) as SQL,
      );
    } else if (role !== 'admin') {
      conditions.push(eq(chatThreads.counselorId, userId));
    }

    const cursorFilter = cursorCondition(
      chatThreads.lastMessageAt,
      'desc',
      chatThreads.id,
      cursor ?? null,
    );
    if (cursorFilter) conditions.push(cursorFilter);

    const take = Math.min(Math.max(Number(limit) || 50, 1), 100);

    const rows = await this.db
      .select({
        ...getTableColumns(chatThreads),
        // Sort key dạng text thô — cursor mang chuỗi này để so sánh
        // chính xác tới 100ns (xem `core/http/cursor.ts`).
        sortKey: datetimeSortKey(chatThreads.lastMessageAt),
      })
      // `limit + 1` → dòng thừa biết ngay còn trang sau hay không.
      .top(take + 1)
      .from(chatThreads)
      .where(and(...conditions))
      .orderBy(desc(chatThreads.lastMessageAt), desc(chatThreads.id));

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const threads = pageRows.map(mapThread);

    const last = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeCursor({
            value: last.sortKey,
            id: last.id,
            kind: 'datetime',
            scope: CHAT_CURSOR_SCOPE,
          })
        : null;

    return { threads, nextCursor };
  }

  /**
   * Lay message history cua thread (cursor pagination).
   * newest-first de FE load tu cuoi.
   */
  async getMessages(
    threadId: string,
    userId: string,
    cursor?: string,
    limit = 50,
    role?: string,
  ): Promise<{ messages: ChatMessageRecord[]; nextCursor?: string }> {
    await this.assertCanRead(threadId, userId, role);

    const take = Math.min(limit, 100);

    const conditions = [eq(chatMessages.threadId, threadId), isNull(chatMessages.deletedAt)];
    if (cursor) {
      conditions.push(lt(chatMessages.createdAt, new Date(cursor).toISOString()));
    }

    const rows = await this.db
      .select()
      .top(take + 1)
      .from(chatMessages)
      .where(and(...conditions))
      .orderBy(desc(chatMessages.createdAt));

    const messages = rows.map(mapMessage);
    if (messages.length > take) {
      const next = messages.pop();
      return { messages: messages.reverse(), nextCursor: next?.createdAt };
    }
    return { messages: messages.reverse(), nextCursor: undefined };
  }

  /**
   * Tim message theo clientMessageId — dung cho WS idempotency check.
   */
  async findMessageByClientId(clientMessageId: string): Promise<ChatMessageRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(chatMessages)
      .where(eq(chatMessages.clientMessageId, clientMessageId));
    const row = rows[0];
    return row ? mapMessage(row) : null;
  }

  /* -------------------------------------------------------------- internals */

  private async findThreadById(threadId: string): Promise<ChatThreadRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(chatThreads)
      .where(and(eq(chatThreads.id, threadId), isNull(chatThreads.deletedAt)));
    const row = rows[0];
    return row ? mapThread(row) : null;
  }

  private async findActiveThread(
    clientId: string,
    counselorId: string,
  ): Promise<ChatThreadRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(chatThreads)
      .where(
        and(
          eq(chatThreads.clientId, clientId),
          eq(chatThreads.counselorId, counselorId),
          sql`NOT EXISTS (SELECT 1 FROM ${sessionRooms} WHERE ${sessionRooms.chatThreadId} = ${chatThreads.id})`,
          isNull(chatThreads.deletedAt),
        ),
      );
    const row = rows[0];
    return row ? mapThread(row) : null;
  }

  /** Thread giám sát đang hoạt động của cặp (client, supervisor). */
  private async findActiveSupervisionThread(
    clientId: string,
    supervisorId: string,
  ): Promise<ChatThreadRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(chatThreads)
      .where(
        and(
          eq(chatThreads.clientId, clientId),
          eq(chatThreads.supervisorId, supervisorId),
          eq(chatThreads.kind, 'supervision'),
          isNull(chatThreads.deletedAt),
        ),
      );
    const row = rows[0];
    return row ? mapThread(row) : null;
  }

  /**
   * Tăng unread count của phía nhận (người gửi không tăng).
   *
   * Thread giám sát không có `counselor_unread_count` riêng cho supervisor —
   * dùng chung cột `counselor_unread_count` làm "unread của phía đối diện
   * client" để không phải thêm cột mới (và không phải migrate lần 2).
   */
  private async bumpUnreadCount(threadId: string, senderId: string): Promise<void> {
    const thread = await this.findThreadById(threadId);
    if (!thread) return;

    const bucket = resolveUnreadBucket(thread, senderId);
    if (bucket === null) return;

    const column =
      bucket === 'client' ? chatThreads.clientUnreadCount : chatThreads.counselorUnreadCount;
    const field = bucket === 'client' ? 'clientUnreadCount' : 'counselorUnreadCount';

    await this.db
      .update(chatThreads)
      .set({ [field]: sql`${column} + 1` })
      .where(eq(chatThreads.id, threadId));
  }

  private async touchLastMessage(threadId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .update(chatThreads)
      .set({ lastMessageAt: now, updatedAt: now })
      .where(eq(chatThreads.id, threadId));
  }
}

/** Sinh chuoi hex ngau nhien ngan. */
function randomHex(len: number): string {
  return randomBytes(len).toString('hex');
}

function mapThread(row: typeof chatThreads.$inferSelect): ChatThreadRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    counselorId: row.counselorId,
    supervisorId: row.supervisorId,
    kind: (row.kind ?? 'care') as ChatThreadKind,
    clientAlias: row.clientAlias,
    lastMessageAt: row.lastMessageAt ?? null,
    clientUnreadCount: row.clientUnreadCount,
    counselorUnreadCount: row.counselorUnreadCount,
    archivedAt: row.archivedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapMessage(row: typeof chatMessages.$inferSelect): ChatMessageRecord {
  return {
    id: row.id,
    threadId: row.threadId,
    senderId: row.senderId,
    senderRole: row.senderRole as ChatSenderRole,
    body: row.body ?? null,
    clientMessageId: row.clientMessageId ?? null,
    readAt: row.readAt ?? null,
    ciphertext: row.ciphertext ?? null,
    nonce: row.nonce ?? null,
    senderPubkeyId: row.senderPubkeyId ?? null,
    signature: row.signature ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
