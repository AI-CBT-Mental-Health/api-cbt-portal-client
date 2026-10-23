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
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import { chatMessages, chatThreads } from '../../../database/drizzle/schema.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { generateAlias, aliasSeedFor } from './alias.js';

/** Gioi han do dai body message. ADR-002 §F Q5. */
export const MAX_MESSAGE_BODY_LENGTH = 4000;
export const MESSAGE_LENGTH_WARN_THRESHOLD = 2000;

/** Vai tro nguoi gui trong thread. */
export type ChatSenderRole = 'client' | 'counselor';

/** Thread chat — shape tương đương entity `ChatThread` cũ. */
export interface ChatThreadRecord {
  id: string;
  clientId: string;
  counselorId: string | null;
  clientAlias: string;
  lastMessageAt: string | null;
  clientUnreadCount: number;
  counselorUnreadCount: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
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
      throw new AppError(ERROR_CODES.INTERNAL_ERROR, 'Khong tao duoc chat thread');
    }

    await this.audit.record({
      actorId: clientId,
      action: 'chat_thread_created',
      entity: 'chat_thread',
      entityId: thread.id,
      metadata: { counselorId, alias: thread.clientAlias },
    });

    return thread;
  }

  /**
   * Kiem tra user la member cua thread.
   * Dung cho WS va REST endpoint.
   *
   * @throws AppError(NOT_FOUND) neu thread khong ton tai.
   * @throws AppError(FORBIDDEN) neu user khong phai member.
   */
  async assertCanMessage(threadId: string, userId: string): Promise<ChatThreadRecord> {
    const thread = await this.findThreadById(threadId);
    if (!thread) {
      throw new AppError(ERROR_CODES.NOT_FOUND, 'Thread không tồn tại');
    }
    if (thread.clientId !== userId && thread.counselorId !== userId) {
      throw new AppError(ERROR_CODES.FORBIDDEN, 'Bạn không phải thành viên của thread này');
    }
    return thread;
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
    const isClient = thread.clientId === senderId;
    const senderRole: ChatSenderRole = isClient ? 'client' : 'counselor';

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
      ciphertext: null,
      nonce: null,
      senderPubkeyId: null,
      createdAt: now,
      updatedAt: now,
    });

    // Cap nhat unread count cua nguoi nhan (nguoi gui khong tang)
    await this.bumpUnreadCount(thread.id, isClient);
    // Cap nhat last_message_at
    await this.touchLastMessage(thread.id);

    await this.audit.record({
      actorId: senderId,
      action: 'chat_message_sent',
      entity: 'chat_message',
      entityId: id,
      metadata: { threadId: thread.id, role: senderRole, bodyLength: body.length, encrypted: false },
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
   * @param envelope.senderPubkeyId ID cua CounselorKey row ma sender su dung
   */
  async saveEncryptedMessage(
    thread: ChatThreadRecord,
    senderId: string,
    envelope: { ciphertext: Buffer; nonce: Buffer; senderPubkeyId: string },
    clientMessageId?: string,
  ): Promise<ChatMessageRecord> {
    if (envelope.ciphertext.length > 8000) {
      throw new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, 'Ciphertext vuot qua 8000 bytes');
    }
    if (envelope.nonce.length !== 24) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Nonce phai dung 24 bytes');
    }

    const isClient = thread.clientId === senderId;
    const senderRole: ChatSenderRole = isClient ? 'client' : 'counselor';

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
      createdAt: now,
      updatedAt: now,
    });

    await this.bumpUnreadCount(thread.id, isClient);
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
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Danh dau thread la da doc boi user.
   * - Reset unread count ve 0.
   * - Set read_at cho cac message chua doc.
   */
  async markRead(threadId: string, userId: string): Promise<void> {
    const thread = await this.assertCanMessage(threadId, userId);
    const isClient = thread.clientId === userId;
    const now = new Date().toISOString();

    // Reset unread count
    await this.db
      .update(chatThreads)
      .set(isClient ? { clientUnreadCount: 0 } : { counselorUnreadCount: 0 })
      .where(eq(chatThreads.id, thread.id));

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
   * Lay thread list cua user (phan trang).
   */
  async listThreads(userId: string, role: 'client' | 'counselor'): Promise<ChatThreadRecord[]> {
    const rows = await this.db
      .select()
      .top(50)
      .from(chatThreads)
      .where(
        and(
          role === 'client'
            ? eq(chatThreads.clientId, userId)
            : eq(chatThreads.counselorId, userId),
          isNull(chatThreads.deletedAt),
        ),
      )
      .orderBy(desc(chatThreads.lastMessageAt));

    return rows.map(mapThread);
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
  ): Promise<{ messages: ChatMessageRecord[]; nextCursor?: string }> {
    await this.assertCanMessage(threadId, userId);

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
          isNull(chatThreads.deletedAt),
        ),
      );
    const row = rows[0];
    return row ? mapThread(row) : null;
  }

  /** Tăng unread count của phía nhận (client gửi → tăng của counselor). */
  private async bumpUnreadCount(threadId: string, senderIsClient: boolean): Promise<void> {
    const column = senderIsClient ? chatThreads.counselorUnreadCount : chatThreads.clientUnreadCount;
    await this.db
      .update(chatThreads)
      .set({ [senderIsClient ? 'counselorUnreadCount' : 'clientUnreadCount']: sql`${column} + 1` })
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
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
