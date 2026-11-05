/**
 * `MessageKeyService` — lưu & trả các wrap khoá nội dung (CK) theo người nhận.
 *
 * ## Mô hình multi-recipient E2E
 *
 * Sender sinh CK (content key) ngẫu nhiên 32 byte cho MỖI tin nhắn, mã hoá
 * plaintext 1 lần bằng CK (XChaCha20-Poly1305, AAD = threadId). Với mỗi
 * người nhận, sender derive 1 wrapping key (X25519 ECDH + HKDF
 * `cbt-chat/v1/wrap`, salt = threadId) rồi mã hoá CK bằng wrapping key đó.
 *
 * Server chỉ giữ CK ở dạng **đã wrap** → KHÔNG derive được CK (thiếu
 * private key).
 *
 * ## Bảo mật
 *
 * - `getWrapForRecipient` LUÔN lọc theo `recipient_user_id` → không bao giờ
 *   trả wrap của user khác (kể cả admin).
 * - Mỗi lần supervisor **không phải thành viên thread** đọc wrap ⇒ ghi audit
 *   `chat_escrow_read`.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import {
  chatMessageKeys,
  chatMessages,
  chatThreads,
  clientProfiles,
  supervisorCounselor,
  userE2eKeys,
  users,
} from '../../../database/drizzle/schema.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { logger } from '../../../core/logger/logger.js';
import { MAX_WRAP_RECIPIENTS, selectWrapRecipients } from '../domain/wrapRecipientPolicy.js';

/** 1 wrap đã lưu (đã decode từ DB). */
export interface StoredWrap {
  recipientUserId: string;
  recipientPubkeyId: string;
  ephemeralPubkey: Buffer;
  nonce: Buffer;
  wrappedKey: Buffer;
}

/** Wrap gửi lên từ FE (đã decode base64). */
export interface WrapInput {
  recipientUserId: string;
  recipientPubkeyId: string;
  ephemeralPubkey: Buffer;
  nonce: Buffer;
  wrappedKey: Buffer;
}

/**
 * 1 wrap của content key (CK) cho 1 người nhận — **wire format** (base64).
 *
 * CK được mã hoá bằng wrapping key = HKDF(X25519(myPriv, recipientPub),
 * salt=threadId, info='cbt-chat/v1/wrap').
 */
export interface WrapPayload {
  /** User id của người nhận. */
  recipientUserId: string;
  /** Id của `user_e2e_keys` mà người nhận dùng để wrap. */
  recipientPubkeyId: string;
  /** Public key tạm (X25519) — 32 bytes, base64. */
  ephemeralPubkey: string;
  /** Nonce mã hoá CK — base64. */
  nonce: string;
  /** CK đã mã hoá — base64. */
  wrappedKey: string;
}

/** 1 người nhận + public key để sender wrap CK. */
export interface RecipientPublicInfo {
  userId: string;
  keyId: string;
  publicKey: string;
  signingPublicKey: string;
}

export class MessageKeyService {
  private readonly audit: DrizzleAuditService;

  constructor(private readonly db: Db) {
    this.audit = new DrizzleAuditService(db);
  }

  // ─── Ghi ────────────────────────────────────────────────────────────────

  /**
   * Lưu các wrap của 1 tin nhắn.
   *
   * Wrap trùng `recipientUserId` bị loại (giữ row đầu) — không ném lỗi vì
   * envelope từ FE có thể vô tình lặp.
   */
  async saveWraps(messageId: string, wraps: WrapPayload[]): Promise<number> {
    if (wraps.length === 0) return 0;

    const seen = new Set<string>();
    const rows = wraps
      .filter((w) => {
        if (seen.has(w.recipientUserId)) return false;
        seen.add(w.recipientUserId);
        return true;
      })
      .map((w) => ({
        id: `cmk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        messageId,
        recipientUserId: w.recipientUserId,
        recipientPubkeyId: w.recipientPubkeyId,
        ephemeralPubkey: Buffer.from(w.ephemeralPubkey, 'base64'),
        nonce: Buffer.from(w.nonce, 'base64'),
        wrappedKey: Buffer.from(w.wrappedKey, 'base64'),
        createdAt: new Date().toISOString(),
      }));

    if (rows.length === 0) return 0;
    await this.db.insert(chatMessageKeys).values(rows);
    return rows.length;
  }

  /**
   * Kiểm tra wrap có nhắm đúng người nhận không.
   *
   * `recipientPubkeyId` phải thuộc về `recipientUserId` → chặn việc client
   * gửi wrap trỏ tới public key của user khác (IDOR dạng khác).
   *
   * @returns Danh sách wrap sai (rỗng = hợp lệ).
   */
  async findInvalidWrapTargets(wraps: WrapPayload[]): Promise<WrapPayload[]> {
    if (wraps.length === 0) return [];

    const keyIds = [...new Set(wraps.map((w) => w.recipientPubkeyId))];
    const rows = await this.db
      .select({ id: userE2eKeys.id, userId: userE2eKeys.userId })
      .from(userE2eKeys)
      .where(and(inArray(userE2eKeys.id, keyIds), isNull(userE2eKeys.deletedAt)));

    const ownerByKeyId = new Map(rows.map((r) => [r.id, r.userId]));
    return wraps.filter((w) => ownerByKeyId.get(w.recipientPubkeyId) !== w.recipientUserId);
  }

  /**
   * Lấy wrap của người gọi cho NHIỀU tin nhắn — 1 query, không N+1.
   *
   * Chỉ trả wrap có `recipient_user_id = người gọi` → không bao giờ lộ wrap
   * của user khác.
   *
   * @param messageIds Danh sách id tin nhắn.
   * @param callerId User hiện tại.
   * @returns Map<messageId, StoredWrap>
   */
  async getWrapsForCaller(
    messageIds: string[],
    callerId: string,
  ): Promise<Map<string, StoredWrap>> {
    const out = new Map<string, StoredWrap>();
    if (messageIds.length === 0 || !callerId) return out;

    const rows = await this.db
      .select()
      .from(chatMessageKeys)
      .where(
        and(
          inArray(chatMessageKeys.messageId, messageIds),
          eq(chatMessageKeys.recipientUserId, callerId),
        ),
      );

    for (const row of rows) {
      out.set(row.messageId, {
        recipientUserId: row.recipientUserId,
        recipientPubkeyId: row.recipientPubkeyId,
        ephemeralPubkey: Buffer.from(row.ephemeralPubkey),
        nonce: Buffer.from(row.nonce),
        wrappedKey: Buffer.from(row.wrappedKey),
      });
    }
    return out;
  }

  /**
   * Ghi audit `chat_escrow_read` cho các tin nhắn mà người gọi đọc qua lớp
   * escrow (supervisor KHÔNG phải thành viên thread).
   *
   * @param messageIds Tin nhắn có wrap của người gọi.
   * @param callerId Người gọi.
   * @param callerRole Vai trò người gọi.
   */
  async auditEscrowReads(
    messageIds: string[],
    callerId: string,
    callerRole: string,
  ): Promise<void> {
    if (messageIds.length === 0) return;

    const threadIds = new Map<string, string>();
    for (const messageId of messageIds) {
      const threadId = await this.getThreadIdOfMessage(messageId);
      if (!threadId) continue;
      const thread = await this.getThread(threadId);
      if (!thread) continue;
      if (MessageKeyService.isThreadMember(thread, callerId)) continue;

      threadIds.set(messageId, threadId);
      await this.audit.record({
        actorId: callerId,
        action: 'chat_escrow_read',
        entity: 'chat_message',
        entityId: messageId,
        metadata: { threadId, role: callerRole },
      });
    }
  }

  // ─── Đọc ───────────────────────────────────────────────────────────────

  /**
   * Wrap của 1 tin nhắn dành cho `recipientUserId` — `null` nếu không có.
   *
   * **Chỉ** trả wrap của chính người nhận. Không có đường nào trả wrap của
   * user khác (kể cả admin).
   */
  async getWrapForRecipient(
    messageId: string,
    recipientUserId: string,
  ): Promise<StoredWrap | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(chatMessageKeys)
      .where(
        and(
          eq(chatMessageKeys.messageId, messageId),
          eq(chatMessageKeys.recipientUserId, recipientUserId),
        ),
      );
    const row = rows[0];
    if (!row) return null;
    return {
      recipientUserId: row.recipientUserId,
      recipientPubkeyId: row.recipientPubkeyId,
      ephemeralPubkey: Buffer.from(row.ephemeralPubkey),
      nonce: Buffer.from(row.nonce),
      wrappedKey: Buffer.from(row.wrappedKey),
    };
  }

  /**
   * Đọc wrap của người gọi cho 1 tin nhắn, kèm audit escrow nếu người gọi là
   * supervisor KHÔNG thuộc thread (tức đọc qua lớp escrow/compliance).
   *
   * @throws AppError FORBIDDEN nếu người gọi không có wrap cho tin nhắn này.
   */
  async readWrapForCaller(
    messageId: string,
    callerId: string,
    callerRole: string,
  ): Promise<StoredWrap> {
    const wrap = await this.getWrapForRecipient(messageId, callerId);
    if (!wrap) {
      throw new AppError(ERROR_CODES.FORBIDDEN, 'Bạn không có quyền xem tin nhắn này');
    }

    // Người nhận là thành viên thread → không phải escrow read.
    const isParticipant = await this.isThreadParticipant(messageId, callerId);
    if (!isParticipant) {
      const threadId = await this.getThreadIdOfMessage(messageId);
      await this.audit.record({
        actorId: callerId,
        action: 'chat_escrow_read',
        entity: 'chat_message',
        entityId: messageId,
        metadata: { threadId, role: callerRole },
      });
    }

    return wrap;
  }

  // ─── Người nhận ─────────────────────────────────────────────────────────

  /**
   * Thread tối thiểu để kiểm tra quyền thành viên.
   *
   * `null` nếu thread không tồn tại (hoặc đã soft-delete).
   */
  async getThreadForMembers(threadId: string): Promise<{
    id: string;
    kind: string;
    clientId: string;
    counselorId: string | null;
    supervisorId: string | null;
  } | null> {
    return this.getThread(threadId);
  }

  /** `userId` có phải thành viên của thread không. */
  static isThreadMember(
    thread: {
      clientId: string;
      counselorId: string | null;
      supervisorId: string | null;
    },
    userId: string,
  ): boolean {
    return (
      thread.clientId === userId ||
      (thread.counselorId != null && thread.counselorId === userId) ||
      (thread.supervisorId != null && thread.supervisorId === userId)
    );
  }

  /**
   * Danh sách người nhận mà sender nên wrap CK cho, kèm public key.
   *
   * @param threadId Thread cần tra.
   * @param senderId Người gửi (không tự wrap cho mình).
   * @returns Danh sách recipient (user id + public key) + supervisor bị cắt.
   */
  async resolveRecipients(
    threadId: string,
    senderId: string,
  ): Promise<{
    recipients: RecipientPublicInfo[];
    droppedSupervisorIds: string[];
    /** User id được KỲ VỌNG có wrap (kể cả chưa có key). */
    expectedUserIds: string[];
  }> {
    const thread = await this.getThread(threadId);
    if (!thread) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Không tìm thấy cuộc trò chuyện');
    }

    const peerUserId = resolvePeer(thread, senderId);
    const supervisorIds = await this.eligibleSupervisors(thread);

    const selection = selectWrapRecipients({
      senderId,
      peerUserId,
      supervisorIds,
      maxRecipients: MAX_WRAP_RECIPIENTS,
    });

    if (selection.droppedSupervisorIds.length > 0) {
      // KHÔNG cắt âm thầm — log cảnh báo để vận hành biết.
      logger.warn(
        {
          threadId,
          senderId,
          droppedCount: selection.droppedSupervisorIds.length,
          limit: MAX_WRAP_RECIPIENTS,
        },
        'E2E wrap recipients: danh sach nguoi nhan vuot gioi han — da cat supervisor',
      );
    }

    const recipients = await this.loadPublicKeys(selection.recipientUserIds);
    return {
      recipients,
      droppedSupervisorIds: selection.droppedSupervisorIds,
      expectedUserIds: selection.recipientUserIds,
    };
  }

  /**
   * Supervisor **đủ điều kiện** được wrap CK cho 1 thread.
   *
   * - Thread `care`: supervisor của bác sĩ đang trò chuyện + supervisor của
   *   bác sĩ được phân công cho client.
   * - Thread `supervision`: supervisor của thread (thành viên) + supervisor
   *   của bác sĩ được phân công cho client.
   *
   * Chỉ supervisor `role='supervisor'` + `status='active'`.
   */
  private async eligibleSupervisors(thread: {
    kind: string;
    clientId: string;
    counselorId: string | null;
    supervisorId: string | null;
  }): Promise<string[]> {
    const counselorIds = new Set<string>();
    if (thread.counselorId) counselorIds.add(thread.counselorId);

    const profileRows = await this.db
      .select({ assignedCounselorId: clientProfiles.assignedCounselorId })
      .top(1)
      .from(clientProfiles)
      .where(and(eq(clientProfiles.userId, thread.clientId), isNull(clientProfiles.deletedAt)));
    const assigned = profileRows[0]?.assignedCounselorId;
    if (assigned) counselorIds.add(assigned);

    const candidateIds = new Set<string>();
    if (thread.supervisorId) candidateIds.add(thread.supervisorId);
    if (counselorIds.size > 0) {
      const supRows = await this.db
        .selectDistinct({ supervisorId: supervisorCounselor.supervisorId })
        .from(supervisorCounselor)
        .where(
          and(
            inArray(supervisorCounselor.counselorId, [...counselorIds]),
            isNull(supervisorCounselor.deletedAt),
          ),
        );
      for (const row of supRows) candidateIds.add(row.supervisorId);
    }
    if (candidateIds.size === 0) return [];

    const activeRows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, [...candidateIds]),
          eq(users.role, 'supervisor'),
          eq(users.status, 'active'),
          isNull(users.deletedAt),
        ),
      );
    return activeRows.map((r) => r.id);
  }

  /** Public key (X25519) + keyId của các user đã có key. */
  private async loadPublicKeys(userIds: string[]): Promise<RecipientPublicInfo[]> {
    if (userIds.length === 0) return [];
    const rows = await this.db
      .select({
        userId: userE2eKeys.userId,
        keyId: userE2eKeys.id,
        publicKey: userE2eKeys.publicKey,
        signingPublicKey: userE2eKeys.signingPublicKey,
      })
      .from(userE2eKeys)
      .where(and(inArray(userE2eKeys.userId, userIds), isNull(userE2eKeys.deletedAt)));
    return rows.map((r) => ({
      userId: r.userId,
      keyId: r.keyId,
      publicKey: Buffer.from(r.publicKey).toString('base64'),
      signingPublicKey: Buffer.from(r.signingPublicKey).toString('base64'),
    }));
  }

  // ─── Helpers ───────────────────────────────────────────────────────────

  private async getThread(threadId: string): Promise<{
    id: string;
    kind: string;
    clientId: string;
    counselorId: string | null;
    supervisorId: string | null;
  } | null> {
    const rows = await this.db
      .select({
        id: chatThreads.id,
        kind: chatThreads.kind,
        clientId: chatThreads.clientId,
        counselorId: chatThreads.counselorId,
        supervisorId: chatThreads.supervisorId,
      })
      .top(1)
      .from(chatThreads)
      .where(and(eq(chatThreads.id, threadId), isNull(chatThreads.deletedAt)));
    return rows[0] ?? null;
  }

  private async getThreadIdOfMessage(messageId: string): Promise<string | null> {
    const rows = await this.db
      .select({ threadId: chatMessages.threadId })
      .top(1)
      .from(chatMessages)
      .where(eq(chatMessages.id, messageId));
    return rows[0]?.threadId ?? null;
  }

  /** Người gọi có phải thành viên của thread chứa tin nhắn này không. */
  private async isThreadParticipant(messageId: string, userId: string): Promise<boolean> {
    // Driver MSSQL của Drizzle 1.0 RC không cho `.top()` sau join → tra
    // message trước, rồi thread.
    const msgRows = await this.db
      .select({ threadId: chatMessages.threadId })
      .top(1)
      .from(chatMessages)
      .where(and(eq(chatMessages.id, messageId), isNull(chatMessages.deletedAt)));
    const threadId = msgRows[0]?.threadId;
    if (!threadId) return false;

    const thread = await this.getThread(threadId);
    if (!thread) return false;
    return (
      thread.clientId === userId ||
      (thread.counselorId != null && thread.counselorId === userId) ||
      (thread.supervisorId != null && thread.supervisorId === userId)
    );
  }
}

/**
 * Bên kia của `senderId` trong thread — `null` nếu sender không phải thành viên.
 *
 * - Thread `care`: client ↔ bác sĩ.
 * - Thread `supervision`: client ↔ giám sát viên.
 */
function resolvePeer(
  thread: { clientId: string; counselorId: string | null; supervisorId: string | null },
  senderId: string,
): string | null {
  if (thread.clientId === senderId) {
    return thread.counselorId ?? thread.supervisorId;
  }
  if (thread.counselorId != null && thread.counselorId === senderId) return thread.clientId;
  if (thread.supervisorId != null && thread.supervisorId === senderId) return thread.clientId;
  return null;
}
