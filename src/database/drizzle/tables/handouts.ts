/**
 * Handout — schema Drizzle (domain `handouts`).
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
  primaryKey,
  foreignKey,
  index,
  check,
} from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

export const handoutDefinitions = mssqlTable(
  'handout_definitions',
  {
    id: nvarchar({ length: 64 }).notNull(),
    createdAt: datetime2('created_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    updatedAt: datetime2('updated_at', { mode: 'string', precision: 7 })
      .default(sql`getdate()`)
      .notNull(),
    deletedAt: datetime2('deleted_at', { mode: 'string', precision: 7 }),
    title: nvarchar({ length: 500 }).notNull(),
    category: nvarchar({ length: 100 }).default('general').notNull(),
    duration: nvarchar({ length: 100 }),
    source: nvarchar({ length: 500 }),
    description: nvarchar({ length: 2000 }),
    fields: ntext(),
    // Printable attachment (PDF/Word/Excel) counselors download for clients.
    fileUrl: nvarchar('file_url', { length: 1000 }),
    filePublicId: nvarchar('file_public_id', { length: 300 }),
    fileName: nvarchar('file_name', { length: 255 }),
    fileSize: int('file_size'),
    fileMime: nvarchar('file_mime', { length: 150 }),
    scope: nvarchar({ length: 16 }).default('global').notNull(),
    createdById: nvarchar('created_by_id', { length: 64 }),
    version: int().default(1).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_0b621796ae3217990a91c4a69d2' }),
    index('IDX_6f5786b692caa601c219274653').on(table.scope, table.createdById),
    index('IDX_b4c14c56c3128f6c312f076be2').on(table.category),
  ],
);

export const handoutSubmissions = mssqlTable(
  'handout_submissions',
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
    handoutId: nvarchar('handout_id', { length: 64 }).notNull(),
    sessionId: nvarchar('session_id', { length: 64 }),
    values: ntext(),
    status: nvarchar({ length: 20 }).default('draft').notNull(),
    reviewedBy: nvarchar('reviewed_by', { length: 64 }),
    feedback: nvarchar({ length: 2000 }),
  },
  (table) => [
    primaryKey({ columns: [table.id], name: 'PK_7999a262ec0af9a953cdf0aa6d3' }),
    foreignKey({
      columns: [table.clientId],
      foreignColumns: [users.id],
      name: 'FK_1f51814d1293f3f9ae9cee8cd01',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.handoutId],
      foreignColumns: [handoutDefinitions.id],
      name: 'FK_be76ef66306e53d6756ba0ab59a',
    }).onDelete('cascade'),
    index('IDX_28e69918565c0a1db989fa30f6').on(table.clientId, table.handoutId),
    check('CK_hs_status', sql`([status]='reviewed' OR [status]='submitted' OR [status]='draft')`),
  ],
);
