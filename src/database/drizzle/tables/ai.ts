import { datetime2, int, mssqlTable, nvarchar, bit, ntext, index } from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';

export const outboxEvents = mssqlTable(
  'outbox_events',
  {
    id: nvarchar({ length: 64 }).notNull().primaryKey(),
    eventType: nvarchar('event_type', { length: 100 }).notNull(),
    aggregateId: nvarchar('aggregate_id', { length: 64 }).notNull(),
    actorId: nvarchar('actor_id', { length: 64 }).notNull(),
    status: nvarchar({ length: 24 }).notNull().default('pending'),
    attempts: int().notNull().default(0),
    claimToken: nvarchar('claim_token', { length: 64 }),
    leaseExpiresAt: datetime2('lease_expires_at', { mode: 'string', precision: 7 }),
    nextAttemptAt: datetime2('next_attempt_at', { mode: 'string', precision: 7 }),
    lastError: nvarchar('last_error', { length: 100 }),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
  },
  (table) => [index('IX_outbox_pending').on(table.status, table.nextAttemptAt)],
);

export const outboxReceipts = mssqlTable('outbox_receipts', {
  eventId: nvarchar('event_id', { length: 64 }).notNull().primaryKey(),
  completedAt: datetime2('completed_at', { mode: 'string', precision: 7 })
    .default(sql`sysutcdatetime()`)
    .notNull(),
});

export const aiDrafts = mssqlTable(
  'ai_drafts',
  {
    id: nvarchar({ length: 64 }).notNull().primaryKey(),
    actorId: nvarchar('actor_id', { length: 64 }).notNull(),
    clientId: nvarchar('client_id', { length: 64 }).notNull(),
    sessionId: nvarchar('session_id', { length: 64 }).notNull(),
    version: int().notNull().default(1),
    status: nvarchar({ length: 24 }).notNull().default('draft'),
    generatedContent: ntext('generated_content').notNull(),
    content: ntext().notNull(),
    approvedBy: nvarchar('approved_by', { length: 64 }),
    approvedAt: datetime2('approved_at', { mode: 'string', precision: 7 }),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`sysutcdatetime()`)
      .notNull(),
  },
  (table) => [index('IX_ai_drafts_session').on(table.sessionId, table.actorId)],
);

export const aiDraftVersions = mssqlTable('ai_draft_versions', {
  id: nvarchar({ length: 64 }).notNull().primaryKey(),
  draftId: nvarchar('draft_id', { length: 64 }).notNull(),
  version: int().notNull(),
  actorId: nvarchar('actor_id', { length: 64 }).notNull(),
  content: ntext().notNull(),
  status: nvarchar({ length: 24 }).notNull(),
  createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
    .default(sql`sysutcdatetime()`)
    .notNull(),
});

export const aiUsageLedger = mssqlTable('ai_usage_ledger', {
  reservationId: nvarchar('reservation_id', { length: 160 }).notNull().primaryKey(),
  feature: nvarchar({ length: 100 }).notNull(),
  userId: nvarchar('user_id', { length: 64 }),
  model: nvarchar({ length: 100 }),
  reservedVnd: int('reserved_vnd').notNull(),
  chargedVnd: int('charged_vnd').notNull(),
  estimated: bit().notNull(),
  status: nvarchar({ length: 24 }).notNull(),
  createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
    .default(sql`sysutcdatetime()`)
    .notNull(),
});
