/**
 * Chat — schema Drizzle (domain `chat`).
 *
 * SINH TỰ ĐỘNG bởi `drizzle-kit pull` (introspect MSSQL), sau đó tách theo
 * domain. Không sửa tay tên cột hay constraint — mọi thứ khớp 1-1 với DB.
 *
 * Nguồn: `drizzle-kit pull` trên DB `cbt_portal` (schema `dbo`).
 * Regenerate: `npm run db:pull` (xem `drizzle.config.ts`).
 */

import {
  mssqlTable,
  nvarchar,
  datetime2,
  int,
  varbinary,
  primaryKey,
  foreignKey,
  index,
  check,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

export const chatThreads = mssqlTable(
  'chat_threads',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    clientId: nvarchar('client_id', { length: 64 }).notNull(),
    /**
     * NULL với thread `supervision`. Xem `kind` bên dưới.
     */
    counselorId: nvarchar('counselor_id', { length: 64 }),
    /** NULL với thread `care`. */
    supervisorId: nvarchar('supervisor_id', { length: 64 }),
    /**
     * `care` — client <-> bác sĩ (luồng điều trị).
     * `supervision` — client <-> giám sát viên, mở được TRƯỚC khi có bác sĩ
     * để supervisor nắm tình trạng client rồi mới duyệt yêu cầu.
     */
    kind: nvarchar({ length: 16 }).default('care').notNull(),
    clientAlias: nvarchar('client_alias', { length: 16 }).notNull(),
    lastMessageAt: datetime2('last_message_at', { mode: 'string', precision: 7 }),
    clientUnreadCount: int('client_unread_count').default(0).notNull(),
    counselorUnreadCount: int('counselor_unread_count').default(0).notNull(),
    archivedAt: datetime2('archived_at', { mode: 'string', precision: 7 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_973a81c0adb9b18a5ea3ef95bf8' }),
    foreignKey({
      columns: [table.counselorId],
      foreignColumns: [users.id],
      name: 'FK_2f000a59162297c819fa8e520c4',
    }),
    foreignKey({
      columns: [table.clientId],
      foreignColumns: [users.id],
      name: 'FK_d4e2ed28335687dac6f6d551a16',
    }),
    foreignKey({
      columns: [table.supervisorId],
      foreignColumns: [users.id],
      name: 'FK_ct_supervisor',
    }),
    index('IDX_c8557fb54e2889181d79c5ad18').on(table.clientId, table.lastMessageAt),
    index('IDX_d5e6b8898bf9502ec36cc8c46e').on(table.counselorId, table.lastMessageAt),
    /** Truy vấn thread giám sát theo supervisor (màn hình duyệt + danh sách chat). */
    index('IDX_ct_supervisor').on(table.supervisorId, table.lastMessageAt),
    check('CK_chat_threads_kind', sql`([kind]='care' OR [kind]='supervision')`),
  ],
);

export const chatMessages = mssqlTable(
  'chat_messages',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    threadId: nvarchar('thread_id', { length: 64 }).notNull(),
    senderId: nvarchar('sender_id', { length: 64 }).notNull(),
    senderRole: nvarchar('sender_role', { length: 16 }).notNull(),
    body: nvarchar({ length: 4000 }),
    clientMessageId: nvarchar('client_message_id', { length: 64 }),
    readAt: datetime2('read_at', { mode: 'string', precision: 7 }),
    ciphertext: varbinary({ length: 'max' }),
    nonce: varbinary({ length: 24 }),
    senderPubkeyId: nvarchar('sender_pubkey_id', { length: 64 }),
    /** Chu ky Ed25519 cua nguoi gui (64 bytes) — xac minh nguon goc envelope. */
    signature: varbinary('signature', { length: 64 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_40c55ee0e571e268b0d3cd37d10' }),
    foreignKey({
      columns: [table.threadId],
      foreignColumns: [chatThreads.id],
      name: 'FK_0b7e57fe586503d477a8d5adaed',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.senderId],
      foreignColumns: [users.id],
      name: 'FK_9e5fc47ecb06d4d7b84633b1718',
    }),
    index('IDX_fd2116a2c1e922ce20984b8e7e').on(table.threadId, table.createdAt),
    /** `supervisor` chỉ hợp lệ trong thread `supervision` — service chịu trách nhiệm kiểm tra chéo. */
    check(
      'CK_cm_sender_role',
      sql`([sender_role]='client' OR [sender_role]='counselor' OR [sender_role]='supervisor')`,
    ),
  ],
);

export const chatSystemEvents = mssqlTable(
  'chat_system_events',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    threadId: nvarchar('thread_id', { length: 64 }).notNull(),
    kind: nvarchar({ length: 32 }).notNull(),
    title: nvarchar({ length: 255 }).notNull(),
    linkTarget: nvarchar('link_target', { length: 500 }).notNull(),
    createdBy: nvarchar('created_by', { length: 64 }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_9ea770f5fef93c3520788c96e54' }),
    foreignKey({
      columns: [table.threadId],
      foreignColumns: [chatThreads.id],
      name: 'FK_5637d9fd00ad4c33742f7f7cff5',
    }).onDelete('cascade'),
    index('IDX_9951760a4cdfa5ae68c8fd41dc').on(table.threadId, table.createdAt),
  ],
);
