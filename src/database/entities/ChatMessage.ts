import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';
import { relationRef, type Relation } from '../utils/relationRef.js';
import type { User } from './User.js';
import type { ChatThread } from './ChatThread.js';

/**
 * ChatMessage — tin nhan trong 1 ChatThread.
 *
 * ADR-002 §4.1:
 * - Phase 7: luu plaintext trong `body`.
 * - Phase 8: `body = NULL`, luu ciphertext/nonce/sender_pubkey_id.
 * - Backward compat: nullable columns cho phep 2 phase song song.
 *
 * Design decisions:
 * - `client_message_id`: UUID tu FE — idempotency, tranh gui 2 lan tao 2 row.
 * - `sender_role`: 'client' | 'counselor' — dinh danh nguoi gui nhanh hon JOIN.
 * - FK sender NO ACTION (khong cascade) de giu audit.
 * - FK thread CASCADE (messages di theo thread).
 * - Filtered index tren `client_message_id` chi non-NULL — nho + nhanh.
 */
@Entity('chat_messages')
@Index(['threadId', 'createdAt'])
export class ChatMessage extends AppBaseEntity {
  /** Thread chua tin nhan. */
  @Column({ name: 'thread_id', type: 'nvarchar', length: 64 })
  threadId!: string;

  @ManyToOne('ChatThread', relationRef('messages'), { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'thread_id' })
  thread!: Relation<ChatThread>

  /** Nguoi gui tin nhan. */
  @Column({ name: 'sender_id', type: 'nvarchar', length: 64 })
  senderId!: string;

  @ManyToOne('User', { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'sender_id' })
  sender!: Relation<User>

  /**
   * Role cua nguoi gui: 'client' | 'counselor'.
   * CHECK constraint tren DB (CK_cm_sender_role).
   * Su dung thay vi suy tu sender.role de tranh JOIN.
   */
  @Column({ name: 'sender_role', type: 'nvarchar', length: 16 })
  senderRole!: 'client' | 'counselor';

  /**
   * Noi dung tin nhan (plaintext Phase 7).
   * Phase 8 se set NULL, chi luu ciphertext/nonce/sender_pubkey_id.
   * Nullable: backward compat khi migrate len Phase 8.
   */
  @Column({ type: 'nvarchar', length: 4000, nullable: true })
  body!: string | null;

  /**
   * UUID tu FE — idempotency key.
   * Neu server da thay message voi cung clientMessageId → return existing,
   * khong insert dup.
   */
  @Column({ name: 'client_message_id', type: 'nvarchar', length: 64, nullable: true })
  clientMessageId!: string | null;

  /** Thoi diem nguoi nhan doc tin nhan. */
  @Column({ name: 'read_at', type: 'datetime2', nullable: true })
  readAt!: Date | null;

  // ─── Phase 8 E2E encryption columns (nullable for Phase 7) ─────────────────

  /**
   * Ciphertext (XChaCha20-Poly1305) — Phase 8.
   * Server luu ciphertext, KHONG luu plaintext.
   */
  @Column({ name: 'ciphertext', type: 'varbinary', length: 8000, nullable: true })
  ciphertext!: Buffer | null;

  /** Nonce 24 bytes cho XChaCha20-Poly1305 — Phase 8. */
  @Column({ name: 'nonce', type: 'varbinary', length: 24, nullable: true })
  nonce!: Buffer | null;

  /** ID cua pubkey nguoi gui (thuong la CounselorKey.id) — Phase 8. */
  @Column({ name: 'sender_pubkey_id', type: 'nvarchar', length: 64, nullable: true })
  senderPubkeyId!: string | null;
}
