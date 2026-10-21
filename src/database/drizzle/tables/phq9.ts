/**
 * Bang `phq9_assessments` — Assessment PHQ-9 lam sang.
 *
 * `severity` la string (enum check constraint). Cac gia tri hop le:
 *   'minimal' | 'mild' | 'moderate' | 'moderately-severe' | 'severe'
 *
 * `crisis` = true neu cau 9 >= 1; can trigger `alerts`.
 *
 * Drizzle 1.0 RC: namespace import `* as t`.
 */
import { sql } from 'drizzle-orm';
import * as t from 'drizzle-orm/mssql-core';

export const phq9Assessments = t.mssqlTable(
  'phq9_assessments',
  {
    id: t.nvarchar({ length: 64 }).primaryKey(),
    clientId: t.nvarchar('client_id', { length: 64 }).notNull(),
    score: t.int().notNull(),
    severity: t.nvarchar({ length: 32 }).notNull(),
    /** Cau 9 >= 1 → true. */
    crisis: t.bit('crisis').default(false).notNull(),
    sessionId: t.nvarchar('session_id', { length: 64 }),
    assessedAt: t.datetime2('assessed_at').notNull(),
    assessedById: t.nvarchar('assessed_by', { length: 64 }),
    createdAt: t
      .datetime2('created_at')
      .default(sql`(getdate())`)
      .notNull(),
    updatedAt: t
      .datetime2('updated_at')
      .default(sql`(getdate())`)
      .notNull(),
    deletedAt: t.datetime2('deleted_at'),
  },
  (table) => [
    // Tuy bien thien moi client, optimized cho truy van recent-by-client.
    t.index('phq9_assessments_client_assessed_idx').on(
      table.clientId,
      table.assessedAt,
    ),
    // Crisis detector query: WHERE crisis = 1 AND assessed_at >= ?
    t.index('phq9_assessments_crisis_idx').on(table.crisis, table.assessedAt),
  ],
);
