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
import type { DataSource, Repository } from 'typeorm';
import { IsNull, Not } from 'typeorm';
import { ChatThread } from '../../../database/entities/ChatThread.js';
import { ChatMessage } from '../../../database/entities/ChatMessage.js';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { generateAlias, aliasSeedFor } from './alias.js';

/** Gioi han do dai body message. ADR-002 §F Q5. */
export const MAX_MESSAGE_BODY_LENGTH = 4000;
export const MESSAGE_LENGTH_WARN_THRESHOLD = 2000;

export class ChatService {
  private readonly threadRepo: Repository<ChatThread>;
  private readonly messageRepo: Repository<ChatMessage>;
  private readonly audit: AuditService;

  constructor(dataSource: DataSource) {
    this.threadRepo = dataSource.getRepository(ChatThread);
    this.messageRepo = dataSource.getRepository(ChatMessage);
    this.audit = new AuditService(dataSource);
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
  async getOrCreateThread(clientId: string, counselorId: string): Promise<ChatThread> {
    // Tim active thread (deleted_at IS NULL)
    const existing = await this.threadRepo.findOne({
      where: { clientId, counselorId, deletedAt: IsNull() },
    });
    if (existing) return existing;

    const thread = this.threadRepo.create({
      id: `ct-${Date.now()}-${randomHex(6)}`,
      clientId,
      counselorId,
      clientAlias: generateAlias(aliasSeedFor(clientId, counselorId)),
      clientUnreadCount: 0,
      counselorUnreadCount: 0,
    });
    await this.threadRepo.save(thread);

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
  async assertCanMessage(threadId: string, userId: string): Promise<ChatThread> {
    const thread = await this.threadRepo.findOne({
      where: { id: threadId, deletedAt: IsNull() },
    });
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
    thread: ChatThread,
    senderId: string,
    body: string,
    clientMessageId?: string,
  ): Promise<ChatMessage> {
    const isClient = thread.clientId === senderId;
    const senderRole: 'client' | 'counselor' = isClient ? 'client' : 'counselor';

    const message = this.messageRepo.create({
      id: `cm-${Date.now()}-${randomHex(6)}`,
      threadId: thread.id,
      senderId,
      senderRole,
      body: body.slice(0, MAX_MESSAGE_BODY_LENGTH),
      clientMessageId: clientMessageId ?? null,
      readAt: null,
    });
    await this.messageRepo.save(message);

    // Cap nhat unread count cua nguoi nhan (nguoi gui khong tang)
    const updateField = isClient ? 'counselorUnreadCount' : 'clientUnreadCount';
    await this.threadRepo.increment({ id: thread.id }, updateField, 1);

    // Cap nhat last_message_at
    await this.threadRepo.update(thread.id, { lastMessageAt: new Date() });

    await this.audit.record({
      actorId: senderId,
      action: 'chat_message_sent',
      entity: 'chat_message',
      entityId: message.id,
      metadata: { threadId: thread.id, role: senderRole, bodyLength: body.length, encrypted: false },
    });

    return message;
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
    thread: ChatThread,
    senderId: string,
    envelope: { ciphertext: Buffer; nonce: Buffer; senderPubkeyId: string },
    clientMessageId?: string,
  ): Promise<ChatMessage> {
    if (envelope.ciphertext.length > 8000) {
      throw new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, 'Ciphertext vuot qua 8000 bytes');
    }
    if (envelope.nonce.length !== 24) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'Nonce phai dung 24 bytes');
    }

    const isClient = thread.clientId === senderId;
    const senderRole: 'client' | 'counselor' = isClient ? 'client' : 'counselor';

    const message = this.messageRepo.create({
      id: `cm-${Date.now()}-${randomHex(6)}`,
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
    });
    await this.messageRepo.save(message);

    const updateField = isClient ? 'counselorUnreadCount' : 'clientUnreadCount';
    await this.threadRepo.increment({ id: thread.id }, updateField, 1);
    await this.threadRepo.update(thread.id, { lastMessageAt: new Date() });

    await this.audit.record({
      actorId: senderId,
      action: 'chat_message_sent',
      entity: 'chat_message',
      entityId: message.id,
      metadata: {
        threadId: thread.id,
        role: senderRole,
        encrypted: true,
        // KHONG log ciphertext length (co the correlate voi message cu the).
      },
    });

    return message;
  }

  /**
   * Danh dau thread la da doc boi user.
   * - Reset unread count ve 0.
   * - Set read_at cho cac message chua doc.
   */
  async markRead(threadId: string, userId: string): Promise<void> {
    const thread = await this.assertCanMessage(threadId, userId);
    const isClient = thread.clientId === userId;
    const unreadField = isClient ? 'clientUnreadCount' : 'counselorUnreadCount';

    // Reset unread count
    await this.threadRepo.update(thread.id, { [unreadField]: 0 });

    // Danh dau cac message chua doc cua nguoi gui
    await this.messageRepo
      .createQueryBuilder()
      .update(ChatMessage)
      .set({ readAt: new Date() })
      .where('thread_id = :threadId AND sender_id != :userId AND read_at IS NULL', {
        threadId,
        userId,
      })
      .execute();
  }

  /**
   * Archive thread (soft-delete).
   * Dung khi counselor muon dong thread hoac khi reassign (ADR-002 §3.3 Q3).
   */
  async archiveThread(threadId: string, userId: string): Promise<void> {
    const thread = await this.assertCanMessage(threadId, userId);
    await this.threadRepo.update(thread.id, { archivedAt: new Date(), deletedAt: new Date() });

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
  async listThreads(userId: string, role: 'client' | 'counselor'): Promise<ChatThread[]> {
    const filter = role === 'client'
      ? { clientId: userId, deletedAt: IsNull() }
      : { counselorId: userId, deletedAt: IsNull() };

    return this.threadRepo.find({
      where: filter,
      order: { lastMessageAt: 'DESC' },
      take: 50,
    });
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
  ): Promise<{ messages: ChatMessage[]; nextCursor?: string }> {
    await this.assertCanMessage(threadId, userId);

    const take = Math.min(limit, 100);
    const where = cursor
      ? { threadId, createdAt: Not(IsNull()) } // cursor-based below
      : { threadId };

    const qb = this.messageRepo
      .createQueryBuilder('m')
      .where('m.thread_id = :threadId', { threadId })
      .andWhere('m.deleted_at IS NULL')
      .orderBy('m.created_at', 'DESC')
      .take(take + 1);

    if (cursor) {
      const cursorDate = new Date(cursor);
      qb.andWhere('m.created_at < :cursor', { cursor: cursorDate });
    }

    const raw = await qb.getMany();

    if (raw.length > take) {
      const next = raw.pop();
      return { messages: raw.reverse(), nextCursor: next?.createdAt.toISOString() };
    }
    return { messages: raw.reverse(), nextCursor: undefined };
  }

  /**
   * Tim message theo clientMessageId — dung cho WS idempotency check.
   */
  async findMessageByClientId(clientMessageId: string): Promise<ChatMessage | null> {
    return this.messageRepo.findOne({ where: { clientMessageId } });
  }
}

/** Sinh chuoi hex ngau nhien ngan. */
function randomHex(len: number): string {
  return randomBytes(len).toString('hex');
}
