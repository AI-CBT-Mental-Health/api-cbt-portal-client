/**
 * Vận hành — schema Drizzle (domain `operations`).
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
  ntext,
  bit,
  primaryKey,
  index,
  uniqueIndex,
  unique,
  check,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';

export const auditLogs = mssqlTable(
  'audit_logs',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    actorId: nvarchar('actor_id', { length: 64 }),
    action: nvarchar({ length: 64 }).notNull(),
    entity: nvarchar({ length: 64 }).notNull(),
    entityId: nvarchar('entity_id', { length: 64 }).notNull(),
    metadata: ntext(),
    ipAddress: nvarchar('ip_address', { length: 64 }),
    userAgent: nvarchar('user_agent', { length: 500 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_1bb179d048bbc581caa3b013439' }),
    index('IDX_4a85d553dbb4006bd350ab6f88').on(table.actorId, table.createdAt),
    index('IDX_82edbc5f8a1821ff01b8b9c865').on(table.entity, table.entityId),
  ],
);

export const rateLimitSettings = mssqlTable(
  'rate_limit_settings',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    settingKey: nvarchar('setting_key', { length: 50 }).notNull(),
    // Rate limiting is opt-in: a limiter only runs when an admin sets this to 1.
    isEnabled: bit('is_enabled').default(false).notNull(),
    reason: nvarchar('reason', { length: 500 }),
    changedBy: nvarchar('changed_by', { length: 64 }),
    expiresAt: datetime2('expires_at', { mode: 'string', precision: 0 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_6f93c172b9d5b51073727b1dd91' }),
    uniqueIndex('IDX_fc7bc03836324c4b81a365b44e').on(table.settingKey),
  ],
);

export const dataRetentionPolicies = mssqlTable(
  'data_retention_policies',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    entity: nvarchar({ length: 64 }).notNull(),
    retentionDays: int('retention_days').notNull(),
    action: nvarchar({ length: 16 }).notNull(),
    isMedical: bit('is_medical').default(false).notNull(),
    cutoffColumn: nvarchar('cutoff_column', { length: 64 }).default('created_at').notNull(),
    lastRunAt: datetime2('last_run_at', { mode: 'string', precision: 7 }),
    lastRowCount: int('last_row_count'),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_f0272039a89c1c0aa616aedeaf5' }),
    unique('UQ_bb7c5d65763fd1ce173448cd0d1').on(table.entity),
  ],
);

export const deletionRequests = mssqlTable(
  'deletion_requests',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    userId: nvarchar('user_id', { length: 64 }).notNull(),
    status: nvarchar({ length: 16 }).default('pending').notNull(),
    reason: nvarchar({ length: 1000 }),
    confirmToken: nvarchar('confirm_token', { length: 128 }).notNull(),
    confirmedAt: datetime2('confirmed_at', { mode: 'string', precision: 7 }),
    scheduledDeletionAt: datetime2('scheduled_deletion_at', { mode: 'string', precision: 7 }),
    completedAt: datetime2('completed_at', { mode: 'string', precision: 7 }),
    cancelledAt: datetime2('cancelled_at', { mode: 'string', precision: 7 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_f8ee986c713abeb93129e4bab0b' }),
    index('IDX_0c59d47bf382a1e57348871987').on(table.userId, table.status),
    index('IDX_5668f70acbc68290e61588523f').on(table.scheduledDeletionAt, table.status),
    index('IDX_5708ce3b5a2ae13fa5b5d2ac6f').on(table.confirmToken),
    unique('UQ_5708ce3b5a2ae13fa5b5d2ac6f0').on(table.confirmToken),
  ],
);

export const crisisResources = mssqlTable(
  'crisis_resources',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    name: nvarchar({ length: 255 }).notNull(),
    phone: nvarchar({ length: 100 }).notNull(),
    availability: nvarchar({ length: 100 }),
    languages: ntext(),
    region: nvarchar({ length: 100 }),
    type: nvarchar({ length: 32 }).default('crisis').notNull(),
    description: nvarchar({ length: 2000 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_c8bbd24dedb06642db2dc5abcfc' }),
    index('IDX_c6fc1aa98cd056da43be654251').on(table.type),
    check(
      'CK_cr_type',
      sql`([type]='text' OR [type]='facility' OR [type]='psychological' OR [type]='emergency' OR [type]='crisis')`,
    ),
  ],
);
