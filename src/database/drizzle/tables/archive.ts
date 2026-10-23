/**
 * Archive — schema Drizzle (domain `archive`).
 *
 * ## Vì sao có file này
 *
 * ADR-002 §10.1 yêu cầu schema `archive` trong cùng DB: 8 bảng mirror
 * bảng gốc, **không có FK** (tránh cycle), mỗi bảng thêm 2 cột
 * `original_id` + `original_created_at` để trace về row gốc.
 *
 * Bản gốc (TypeORM) từng có migration `1780000000000-CreateRetentionAndArchiveSchema.ts`,
 * nhưng file đó bị xoá ở commit `649176a` khi gộp migration về 1 file
 * `migrationV1.ts` — mà `migrationV1.ts` **không** tạo schema `archive`.
 * Hệ quả: `RetentionArchiver.archiveBatch()` của bản TypeORM sẽ ném lỗi
 * "Invalid object name 'archive.chat_messages'" nếu chạy thật.
 *
 * Vì vậy ở Pha 4 (migrate sang Drizzle) ta:
 * 1. Khai báo 8 bảng archive trong schema Drizzle (file này).
 * 2. Sinh migration `drizzle-kit generate --custom` để tạo schema + bảng.
 * 3. `RetentionArchiver` dùng Drizzle query builder (không raw SQL) nên
 *    tên bảng có schema prefix tự động.
 *
 * ## Lưu ý cấu trúc
 *
 * - Cột `original_id` + `original_created_at` là **composite PK** — một row
 *   gốc có thể bị archive nhiều lần (mỗi lần 1 bản ghi lịch sử).
 * - `archived_at` mặc định `SYSUTCDATETIME()`.
 * - Cột `metadata` của `archive.audit_logs` là `nvarchar(max)` (khác bản
 *   gốc `ntext` — vì `ntext` không còn được khuyến nghị, và bản gốc đã
 *   dùng `nvarchar(max)` trong migration archive).
 */
import {
  mssqlSchema,
  nvarchar,
  datetime2,
  int,
  varbinary,
  primaryKey,
  index,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';

/** Schema `archive` trong DB `cbt_portal`. */
export const archiveSchema = mssqlSchema('archive');

/* ── archive.chat_messages ─────────────────────────────────────────────── */
export const archiveChatMessages = archiveSchema.table(
  'chat_messages',
  {
    originalId: nvarchar('original_id', { length: 64 }).notNull(),
    originalCreatedAt: datetime2('original_created_at', { mode: 'string', precision: 7 }).notNull(),
    archivedAt: datetime2('archived_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
    threadId: nvarchar('thread_id', { length: 64 }),
    senderId: nvarchar('sender_id', { length: 64 }),
    senderRole: nvarchar('sender_role', { length: 16 }),
    body: nvarchar('body', { length: 4000 }),
    clientMessageId: nvarchar('client_message_id', { length: 64 }),
    readAt: datetime2('read_at', { mode: 'string', precision: 7 }),
    ciphertext: varbinary('ciphertext', { length: 8000 }),
    nonce: varbinary('nonce', { length: 24 }),
    senderPubkeyId: nvarchar('sender_pubkey_id', { length: 64 }),
  },
  (table) => [
    primaryKey({
      columns: [table.originalId, table.originalCreatedAt],
      name: 'PK_arc_chat_messages',
    }),
    index('IX_arc_cm_thread').on(table.threadId, table.originalCreatedAt),
    index('IX_arc_cm_sender').on(table.senderId),
  ],
);

/* ── archive.chat_threads ──────────────────────────────────────────────── */
export const archiveChatThreads = archiveSchema.table(
  'chat_threads',
  {
    originalId: nvarchar('original_id', { length: 64 }).notNull(),
    originalCreatedAt: datetime2('original_created_at', { mode: 'string', precision: 7 }).notNull(),
    archivedAt: datetime2('archived_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
    clientId: nvarchar('client_id', { length: 64 }),
    counselorId: nvarchar('counselor_id', { length: 64 }),
    clientAlias: nvarchar('client_alias', { length: 16 }),
    lastMessageAt: datetime2('last_message_at', { mode: 'string', precision: 7 }),
    clientUnreadCount: int('client_unread_count'),
    counselorUnreadCount: int('counselor_unread_count'),
    originalArchivedAt: datetime2('original_archived_at', { mode: 'string', precision: 7 }),
  },
  (table) => [
    primaryKey({
      columns: [table.originalId, table.originalCreatedAt],
      name: 'PK_arc_chat_threads',
    }),
    index('IX_arc_ct_client').on(table.clientId, table.originalCreatedAt),
    index('IX_arc_ct_counselor').on(table.counselorId, table.originalCreatedAt),
  ],
);

/* ── archive.connection_requests ───────────────────────────────────────── */
export const archiveConnectionRequests = archiveSchema.table(
  'connection_requests',
  {
    originalId: nvarchar('original_id', { length: 64 }).notNull(),
    originalCreatedAt: datetime2('original_created_at', { mode: 'string', precision: 7 }).notNull(),
    archivedAt: datetime2('archived_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
    clientId: nvarchar('client_id', { length: 64 }),
    counselorId: nvarchar('counselor_id', { length: 64 }),
    status: nvarchar('status', { length: 20 }),
    message: nvarchar('message', { length: 1000 }),
    proposedAt: datetime2('proposed_at', { mode: 'string', precision: 7 }),
    respondedAt: datetime2('responded_at', { mode: 'string', precision: 7 }),
    declineReason: nvarchar('decline_reason', { length: 500 }),
    sessionId: nvarchar('session_id', { length: 64 }),
    raceGroupId: nvarchar('race_group_id', { length: 64 }),
    raceExpiresAt: datetime2('race_expires_at', { mode: 'string', precision: 7 }),
    racePosition: int('race_position'),
  },
  (table) => [
    primaryKey({
      columns: [table.originalId, table.originalCreatedAt],
      name: 'PK_arc_connection_requests',
    }),
    index('IX_arc_cr_client').on(table.clientId, table.originalCreatedAt),
    index('IX_arc_cr_counselor').on(table.counselorId, table.originalCreatedAt),
  ],
);

/* ── archive.therapy_sessions ──────────────────────────────────────────── */
export const archiveTherapySessions = archiveSchema.table(
  'therapy_sessions',
  {
    originalId: nvarchar('original_id', { length: 64 }).notNull(),
    originalCreatedAt: datetime2('original_created_at', { mode: 'string', precision: 7 }).notNull(),
    archivedAt: datetime2('archived_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
    clientId: nvarchar('client_id', { length: 64 }),
    clientName: nvarchar('client_name', { length: 255 }),
    counselorId: nvarchar('counselor_id', { length: 64 }),
    courseId: nvarchar('course_id', { length: 64 }),
    sessionNumber: int('session_number'),
    title: nvarchar('title', { length: 500 }),
    scheduledAt: datetime2('scheduled_at', { mode: 'string', precision: 7 }),
    durationMin: int('duration_min'),
    status: nvarchar('status', { length: 20 }),
    type: nvarchar('type', { length: 20 }),
    videoUrl: nvarchar('video_url', { length: 500 }),
    notes: nvarchar('notes', { length: 4000 }),
    recurringRuleId: nvarchar('recurring_rule_id', { length: 64 }),
  },
  (table) => [
    primaryKey({
      columns: [table.originalId, table.originalCreatedAt],
      name: 'PK_arc_therapy_sessions',
    }),
    index('IX_arc_ts_client').on(table.clientId, table.originalCreatedAt),
    index('IX_arc_ts_counselor').on(table.counselorId, table.originalCreatedAt),
  ],
);

/* ── archive.audit_logs ────────────────────────────────────────────────── */
export const archiveAuditLogs = archiveSchema.table(
  'audit_logs',
  {
    originalId: nvarchar('original_id', { length: 64 }).notNull(),
    originalCreatedAt: datetime2('original_created_at', { mode: 'string', precision: 7 }).notNull(),
    archivedAt: datetime2('archived_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
    actorId: nvarchar('actor_id', { length: 64 }),
    action: nvarchar('action', { length: 64 }),
    entity: nvarchar('entity', { length: 64 }),
    entityId: nvarchar('entity_id', { length: 64 }),
    metadata: nvarchar('metadata', { length: 'max' }),
    ipAddress: nvarchar('ip_address', { length: 64 }),
    userAgent: nvarchar('user_agent', { length: 500 }),
  },
  (table) => [
    primaryKey({
      columns: [table.originalId, table.originalCreatedAt],
      name: 'PK_arc_audit_logs',
    }),
    index('IX_arc_al_entity').on(table.entity, table.entityId),
    index('IX_arc_al_actor').on(table.actorId, table.originalCreatedAt),
  ],
);

/* ── archive.alerts ────────────────────────────────────────────────────── */
export const archiveAlerts = archiveSchema.table(
  'alerts',
  {
    originalId: nvarchar('original_id', { length: 64 }).notNull(),
    originalCreatedAt: datetime2('original_created_at', { mode: 'string', precision: 7 }).notNull(),
    archivedAt: datetime2('archived_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
    clientId: nvarchar('client_id', { length: 64 }),
    counselorId: nvarchar('counselor_id', { length: 64 }),
    severity: nvarchar('severity', { length: 16 }),
    type: nvarchar('type', { length: 32 }),
    title: nvarchar('title', { length: 500 }),
    description: nvarchar('description', { length: 2000 }),
    triggeredAt: datetime2('triggered_at', { mode: 'string', precision: 7 }),
    status: nvarchar('status', { length: 20 }),
    assignedTo: nvarchar('assigned_to', { length: 64 }),
    resolutionNotes: nvarchar('resolution_notes', { length: 2000 }),
    resolvedAt: datetime2('resolved_at', { mode: 'string', precision: 7 }),
  },
  (table) => [
    primaryKey({
      columns: [table.originalId, table.originalCreatedAt],
      name: 'PK_arc_alerts',
    }),
    index('IX_arc_ale_client').on(table.clientId, table.originalCreatedAt),
    index('IX_arc_ale_status').on(table.status, table.originalCreatedAt),
  ],
);

/* ── archive.notification_logs ─────────────────────────────────────────── */
export const archiveNotificationLogs = archiveSchema.table(
  'notification_logs',
  {
    originalId: nvarchar('original_id', { length: 64 }).notNull(),
    originalCreatedAt: datetime2('original_created_at', { mode: 'string', precision: 7 }).notNull(),
    archivedAt: datetime2('archived_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
    userId: nvarchar('user_id', { length: 64 }),
    eventType: nvarchar('event_type', { length: 64 }),
    channel: nvarchar('channel', { length: 16 }),
    status: nvarchar('status', { length: 16 }),
    providerId: nvarchar('provider_id', { length: 256 }),
    errorMessage: nvarchar('error_message', { length: 1000 }),
    sentAt: datetime2('sent_at', { mode: 'string', precision: 7 }),
    deliveredAt: datetime2('delivered_at', { mode: 'string', precision: 7 }),
  },
  (table) => [
    primaryKey({
      columns: [table.originalId, table.originalCreatedAt],
      name: 'PK_arc_notification_logs',
    }),
    index('IX_arc_nl_user').on(table.userId, table.originalCreatedAt),
  ],
);

/* ── archive.refresh_tokens ────────────────────────────────────────────── */
export const archiveRefreshTokens = archiveSchema.table(
  'refresh_tokens',
  {
    originalId: nvarchar('original_id', { length: 64 }).notNull(),
    originalCreatedAt: datetime2('original_created_at', { mode: 'string', precision: 7 }).notNull(),
    archivedAt: datetime2('archived_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
    userId: nvarchar('user_id', { length: 64 }),
    tokenHash: nvarchar('token_hash', { length: 128 }),
    expiresAt: datetime2('expires_at', { mode: 'string', precision: 7 }),
    revokedAt: datetime2('revoked_at', { mode: 'string', precision: 7 }),
    userAgent: nvarchar('user_agent', { length: 500 }),
    ipAddress: nvarchar('ip_address', { length: 64 }),
  },
  (table) => [
    primaryKey({
      columns: [table.originalId, table.originalCreatedAt],
      name: 'PK_arc_refresh_tokens',
    }),
    index('IX_arc_rt_user').on(table.userId, table.originalCreatedAt),
  ],
);
