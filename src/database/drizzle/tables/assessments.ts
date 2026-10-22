/**
 * Danh giá lâm sàng — schema Drizzle (domain `assessments`).
 *
 * SINH TỰ ĐỘNG bởi `drizzle-kit pull` (introspect MSSQL), sau đó tách theo
 * domain. Không sửa tay tên cột hay constraint — mọi thứ khớp 1-1 với DB.
 *
 * Nguồn: `drizzle-kit pull` trên DB `cbt_portal` (schema `dbo`).
 * Regenerate: `npm run db:pull` (xem `drizzle.config.ts`).
 */

import { mssqlTable, nvarchar, datetime2, int, ntext, bit, primaryKey, foreignKey, index, check } from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

export const phq9Assessments = mssqlTable("phq9_assessments", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	score: int().notNull(),
	severity: nvarchar({ length: 32 }).notNull(),
	crisis: bit().default(false).notNull(),
	sessionId: nvarchar("session_id", { length: 64 }),
	assessedAt: datetime2("assessed_at", { mode: 'string', precision: 7 }).notNull(),
	assessedBy: nvarchar("assessed_by", { length: 64 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_83bcc40884cd13a42ef1bcbf3c0"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_29532070fbbe7f8307ea1b4c1ec"
	}),
	index("IDX_cda504334a3c3585fdb28bbcb9").on(table.clientId, table.assessedAt),
check("CK_phq9_score", sql`([score]>=(0) AND [score]<=(27))`),check("CK_phq9_sev", sql`([severity]='severe' OR [severity]='moderately-severe' OR [severity]='moderate' OR [severity]='mild' OR [severity]='minimal')`),]);

export const phq9Responses = mssqlTable("phq9_responses", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	assessmentId: nvarchar("assessment_id", { length: 64 }).notNull(),
	questionNumber: int("question_number").notNull(),
	value: int().notNull(),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_eda42a7580f1c4d41203ff46097"}),
	foreignKey({
		columns: [table.assessmentId],
		foreignColumns: [phq9Assessments.id],
		name: "FK_71a6c2258b4574ef32567153af9"
	}),
check("CK_pr_qnum", sql`([question_number]>=(1) AND [question_number]<=(9))`),check("CK_pr_value", sql`([value]>=(0) AND [value]<=(3))`),]);

export const gad7Assessments = mssqlTable("gad7_assessments", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	score: int().notNull(),
	severity: nvarchar({ length: 32 }).notNull(),
	sessionId: nvarchar("session_id", { length: 64 }),
	assessedAt: datetime2("assessed_at", { mode: 'string', precision: 7 }).notNull(),
	assessedBy: nvarchar("assessed_by", { length: 64 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_2d43bedfc2a7ce8816976be0cb9"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_9b0c9a625391cfa5bc61dcdfcf8"
	}),
	index("IDX_adbd8ba7e359d823a79b1ebf6b").on(table.clientId, table.assessedAt),
check("CK_gad7_score", sql`([score]>=(0) AND [score]<=(21))`),]);

export const gad7Responses = mssqlTable("gad7_responses", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	assessmentId: nvarchar("assessment_id", { length: 64 }).notNull(),
	questionNumber: int("question_number").notNull(),
	value: int().notNull(),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_71882a3da823a6878eb9e57b881"}),
	foreignKey({
		columns: [table.assessmentId],
		foreignColumns: [gad7Assessments.id],
		name: "FK_e7a644dbc36e19abab745d12076"
	}),
check("CK_gr_qnum", sql`([question_number]>=(1) AND [question_number]<=(7))`),check("CK_gr_value", sql`([value]>=(0) AND [value]<=(3))`),]);

export const suicideRiskAssessments = mssqlTable("suicide_risk_assessments", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	ideation: bit().default(false).notNull(),
	reasonsForLiving: bit("reasons_for_living").default(false).notNull(),
	intent: bit().default(false).notNull(),
	plan: bit().default(false).notNull(),
	hopelessness: bit().default(false).notNull(),
	reasonsForHopelessness: ntext("reasons_for_hopelessness"),
	riskLevel: nvarchar("risk_level", { length: 16 }).notNull(),
	assessedBy: nvarchar("assessed_by", { length: 64 }).notNull(),
	assessedAt: datetime2("assessed_at", { mode: 'string', precision: 7 }).notNull(),
	sessionId: nvarchar("session_id", { length: 64 }),
	notes: nvarchar({ length: 2000 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_eff9ae86a7a6b7f00c63a9d1502"}),
	foreignKey({
		columns: [table.assessedBy],
		foreignColumns: [users.id],
		name: "FK_92dd28bb411c676aaf267dd943d"
	}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_b7090ec0f9295a10014af65c96f"
	}),
	index("IDX_2cfe67205d31598753674ffe2b").on(table.clientId, table.assessedAt),
	index("IDX_ed3f01b6b1bb86127e380cebe8").on(table.riskLevel),
check("CK_sra_risk", sql`([risk_level]='high' OR [risk_level]='moderate' OR [risk_level]='low')`),]);

export const safetyPlans = mssqlTable("safety_plans", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	warningSigns: ntext("warning_signs"),
	internalCoping: ntext("internal_coping"),
	socialDistractions: ntext("social_distractions"),
	supportContacts: ntext("support_contacts"),
	professionalContacts: ntext("professional_contacts"),
	lethalMeans: ntext("lethal_means"),
	reasonsToLive: ntext("reasons_to_live"),
	location: nvarchar({ length: 255 }),
	emergencyContact: nvarchar("emergency_contact", { length: 50 }),
	completionPercent: int("completion_percent").default(0).notNull(),
	isActive: bit("is_active").default(true).notNull(),
	createdBy: nvarchar("created_by", { length: 64 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_20b0f16be4a56d72a0573175c61"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_ccc173d900f5286f93a6c192a6c"
	}),
	index("IDX_9768b7b288240c60ebae42b73d").on(table.clientId, table.isActive),
check("CK_sp_pct", sql`([completion_percent]>=(0) AND [completion_percent]<=(100))`),]);
