/**
 * Bang `alerts` — Canh bao an toan (crisis detector, manual tu counselor).
 *
 * 4 cot `nvarchar` la enum constraint `CHECK IN (...)` — se them thu cong
 * trong migration SQL (Pha 1 follow-up).
 *
 * Severity: 'low' | 'medium' | 'high'
 * Status:   'pending' | 'acknowledged' | 'resolved' | 'dismissed'
 */
import { sql } from 'drizzle-orm';
import * as t from 'drizzle-orm/mssql-core';

export const alerts = t.mssqlTable(
  'alerts',
  {
    id: t.nvarchar({ length: 64 }).primaryKey(),
    clientId: t.nvarchar('client_id', { length: 64 }),
    counselorId: t.nvarchar('counselor_id', { length: 64 }),
    severity: t.nvarchar({ length: 16 }).default('medium').notNull(),
    type: t.nvarchar({ length: 32 }).default('crisis').notNull(),
    title: t.nvarchar({ length: 500 }).notNull(),
    description: t.nvarchar({ length: 2000 }),
    /** Thoi diem su kien xay ra (khac created_at = luc ghi DB). */
    triggeredAt: t.datetime2('triggered_at'),
    status: t.nvarchar({ length: 20 }).default('pending').notNull(),
    assignedToId: t.nvarchar('assigned_to', { length: 64 }),
    resolutionNotes: t.nvarchar('resolution_notes', { length: 2000 }),
    resolvedAt: t.datetime2('resolved_at'),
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
    // Dashboard admin: loc theo status + severity.
    t.index('alerts_status_severity_idx').on(table.status, table.severity),
    // Loc theo client (vd. timeline trang client).
    t.index('alerts_client_id_idx').on(table.clientId),
    // Loc theo counselor (vd. caseload view).
    t.index('alerts_assigned_to_idx').on(table.assignedToId),
  ],
);
