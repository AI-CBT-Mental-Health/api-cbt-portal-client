/**
 * Cảnh báo lâm sàng — schema Drizzle (domain `alerts`).
 *
 * SINH TỰ ĐỘNG bởi `drizzle-kit pull` (introspect MSSQL), sau đó tách theo
 * domain. Không sửa tay tên cột hay constraint — mọi thứ khớp 1-1 với DB.
 *
 * Nguồn: `drizzle-kit pull` trên DB `cbt_portal` (schema `dbo`).
 * Regenerate: `npm run db:pull` (xem `drizzle.config.ts`).
 */

import { mssqlTable, nvarchar, datetime2, primaryKey, foreignKey, index, check } from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

export const alerts = mssqlTable("alerts", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }),
	counselorId: nvarchar("counselor_id", { length: 64 }),
	severity: nvarchar({ length: 16 }).default("medium").notNull(),
	type: nvarchar({ length: 32 }).default("crisis").notNull(),
	title: nvarchar({ length: 500 }).notNull(),
	description: nvarchar({ length: 2000 }),
	triggeredAt: datetime2("triggered_at", { mode: 'string', precision: 7 }),
	status: nvarchar({ length: 20 }).default("pending").notNull(),
	assignedTo: nvarchar("assigned_to", { length: 64 }),
	resolutionNotes: nvarchar("resolution_notes", { length: 2000 }),
	resolvedAt: datetime2("resolved_at", { mode: 'string', precision: 7 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_60f895662df096bfcdfab7f4b96"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_ab8ce47f6137bdfdd9d58f6c8e6"
	}),
	index("IDX_790715658ee90620af89ccf5c4").on(table.status, table.severity),
	index("IDX_ab8ce47f6137bdfdd9d58f6c8e").on(table.clientId),
check("CK_al_sev", sql`([severity]='high' OR [severity]='medium' OR [severity]='low')`),check("CK_al_status", sql`([status]='dismissed' OR [status]='resolved' OR [status]='acknowledged' OR [status]='pending')`),]);
