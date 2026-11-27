import { datetime2, int, mssqlTable, nvarchar, bit } from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';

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
