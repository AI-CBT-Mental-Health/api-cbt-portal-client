/**
 * Hồ sơ CBT — schema Drizzle (domain `clinical`).
 *
 * SINH TỰ ĐỘNG bởi `drizzle-kit pull` (introspect MSSQL), sau đó tách theo
 * domain. Không sửa tay tên cột hay constraint — mọi thứ khớp 1-1 với DB.
 *
 * Nguồn: `drizzle-kit pull` trên DB `cbt_portal` (schema `dbo`).
 * Regenerate: `npm run db:pull` (xem `drizzle.config.ts`).
 */

import { mssqlTable, nvarchar, datetime2, date, int, ntext, bit, primaryKey, foreignKey, index, check } from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

export const abcRecords = mssqlTable("abc_records", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	activatingEvent: nvarchar("activating_event", { length: 2000 }),
	thoughts: nvarchar({ length: 4000 }),
	consequencesEmotions: ntext("consequences_emotions"),
	consequencesBehaviors: ntext("consequences_behaviors"),
	consequencesPhysical: ntext("consequences_physical"),
	dAlternativeEmotions: ntext("d_alternative_emotions"),
	dAlternativeBehaviors: ntext("d_alternative_behaviors"),
	reasoningDirection: nvarchar("reasoning_direction", { length: 2000 }),
	taskType: nvarchar("task_type", { length: 16 }).default("original").notNull(),
	sessionId: nvarchar("session_id", { length: 64 }),
	createdBy: nvarchar("created_by", { length: 64 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_ebe5add21e3dedfa9a5238aa258"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_7e31d0ff7aa349a1b210553146a"
	}),
	index("IDX_587bf9390a14115380b7c066d0").on(table.clientId, table.createdAt),
check("CK_abc_task", sql`([task_type]='variation' OR [task_type]='original')`),]);

export const thoughtRecords = mssqlTable("thought_records", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	kind: nvarchar({ length: 16 }).default("3col").notNull(),
	event: nvarchar({ length: 2000 }),
	automaticThoughts: nvarchar("automatic_thoughts", { length: 4000 }),
	emotions: nvarchar({ length: 4000 }),
	moodBefore: int("mood_before"),
	moodAfter: int("mood_after"),
	intermediateBeliefs: ntext("intermediate_beliefs"),
	coreBelief: nvarchar("core_belief", { length: 1000 }),
	cognitiveDistortions: ntext("cognitive_distortions"),
	evidenceFor: nvarchar("evidence_for", { length: 4000 }),
	evidenceAgainst: nvarchar("evidence_against", { length: 4000 }),
	balancedThoughts: nvarchar("balanced_thoughts", { length: 4000 }),
	sessionId: nvarchar("session_id", { length: 64 }),
	createdBy: nvarchar("created_by", { length: 64 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_cbefc6ae7b38b84c91d7abcf000"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_9856c140521f3455d99e9bf711b"
	}),
	index("IDX_fd091bf3072f070e227a6188a2").on(table.clientId, table.createdAt),
check("CK_tr_kind", sql`([kind]='7col' OR [kind]='3col')`),check("CK_tr_mood", sql`(([mood_before] IS NULL OR [mood_before]>=(0) AND [mood_before]<=(100)) AND ([mood_after] IS NULL OR [mood_after]>=(0) AND [mood_after]<=(100)))`),]);

export const problemLists = mssqlTable("problem_lists", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	sessionId: nvarchar("session_id", { length: 64 }),
	item: nvarchar({ length: 1000 }).notNull(),
	priority: int().default(3).notNull(),
	status: nvarchar({ length: 20 }).default("open").notNull(),
	goalLinked: nvarchar("goal_linked", { length: 1000 }),
	createdBy: nvarchar("created_by", { length: 64 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_bf4a4588bedf0fe97a997236f56"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_cdfd674d0956844aa8dfa12efc7"
	}),
	index("IDX_195748660a10579829d326221d").on(table.clientId, table.status),
check("CK_pl_status", sql`([status]='resolved' OR [status]='addressed' OR [status]='open')`),]);

export const problemSolvingRecords = mssqlTable("problem_solving_records", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	solvedStep: nvarchar("solved_step", { length: 1 }).default("S").notNull(),
	situation: nvarchar({ length: 2000 }),
	optionsConsidered: ntext("options_considered"),
	chosenSolution: nvarchar("chosen_solution", { length: 2000 }),
	implementationStatus: nvarchar("implementation_status", { length: 20 }).default("pending").notNull(),
	implementationNote: nvarchar("implementation_note", { length: 2000 }),
	sessionId: nvarchar("session_id", { length: 64 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_fc9d135167af7a59a37307a0ccf"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_3f352039920f046f53a92aa300a"
	}),
	index("IDX_3024e87f0ca2f38b0ec48eaaec").on(table.clientId, table.createdAt),
check("CK_psr_status", sql`([implementation_status]='done' OR [implementation_status]='in_progress' OR [implementation_status]='pending')`),check("CK_psr_step", sql`([solved_step]='D' OR [solved_step]='E' OR [solved_step]='V' OR [solved_step]='L' OR [solved_step]='O' OR [solved_step]='S')`),]);

export const moodLogs = mssqlTable("mood_logs", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	loggedOn: date("logged_on", { mode: 'string' }).notNull(),
	mood: int().notNull(),
	energy: int(),
	anxiety: int(),
	sleep: int(),
	note: nvarchar({ length: 2000 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_3b000e95f373708c5abf91f8a60"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_268944254b7a13557227d3aaf1a"
	}),
	index("IDX_d9675c51d86e567d2a5cfa1c70").on(table.clientId, table.loggedOn),
check("CK_ml_scale", sql`([mood]>=(0) AND [mood]<=(10))`),]);

export const behavioralActivations = mssqlTable("behavioral_activations", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	activity: nvarchar({ length: 1000 }).notNull(),
	mastery: int().default(0).notNull(),
	pleasure: int().default(0).notNull(),
	scheduledFor: datetime2("scheduled_for", { mode: 'string', precision: 7 }),
	completedAt: datetime2("completed_at", { mode: 'string', precision: 7 }),
	isCompleted: bit("is_completed").default(false).notNull(),
	sessionId: nvarchar("session_id", { length: 64 }),
	note: nvarchar({ length: 1000 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_5528b328e7248726fbfa8ac6fa1"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_f5abe602436e658fff05f93ef9e"
	}),
	index("IDX_2613d2ec55b763c12594e8144d").on(table.clientId, table.scheduledFor),
check("CK_ba_scale", sql`([mastery]>=(0) AND [mastery]<=(10) AND [pleasure]>=(0) AND [pleasure]<=(10))`),]);

export const exposureHierarchies = mssqlTable("exposure_hierarchies", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	site: nvarchar({ length: 500 }),
	situationalType: nvarchar("situational_type", { length: 16 }).default("in-vivo").notNull(),
	sudsBefore: int("suds_before").default(50).notNull(),
	sudsAfter: int("suds_after"),
	sudsPeak: int("suds_peak"),
	safetyBehaviors: ntext("safety_behaviors"),
	exerciseDate: datetime2("exercise_date", { mode: 'string', precision: 7 }),
	note: nvarchar({ length: 2000 }),
	isCompleted: bit("is_completed").default(false).notNull(),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_df3034693187eeb6a70cf9951ac"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_ba68f26b36938d80b923bec4943"
	}),
	index("IDX_ba68f26b36938d80b923bec494").on(table.clientId),
check("CK_eh_suds", sql`([suds_before]>=(0) AND [suds_before]<=(100))`),check("CK_eh_type", sql`([situational_type]='interoceptive' OR [situational_type]='imaginal' OR [situational_type]='in-vivo')`),]);

export const relaxationPracticeLogs = mssqlTable("relaxation_practice_logs", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	technique: nvarchar({ length: 32 }).notNull(),
	durationMin: int("duration_min").default(10).notNull(),
	practicedAt: datetime2("practiced_at", { mode: 'string', precision: 7 }).notNull(),
	selfRatedRelief: int("self_rated_relief"),
	note: nvarchar({ length: 2000 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_1b5913c532bf31db24b8f8af9db"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_50d225e1558e9c9a692a111e79e"
	}),
	index("IDX_f1e2bd2742f58995a267252f80").on(table.clientId, table.practicedAt),
check("CK_rpl_tech", sql`([technique]='imagery' OR [technique]='deep-breathing' OR [technique]='pmr')`),]);

export const caseConceptualizations = mssqlTable("case_conceptualizations", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	counselorId: nvarchar("counselor_id", { length: 64 }).notNull(),
	sessionId: nvarchar("session_id", { length: 64 }),
	earlyExperiences: nvarchar("early_experiences", { length: 4000 }),
	environmentalStressors: ntext("environmental_stressors"),
	coreBeliefs: ntext("core_beliefs"),
	automaticThoughts: ntext("automatic_thoughts"),
	physicalSymptoms: ntext("physical_symptoms"),
	behavior: ntext(),
	feelingsEmotions: ntext("feelings_emotions"),
	situation: nvarchar({ length: 4000 }),
	hypothesis: nvarchar({ length: 4000 }),
	treatmentPlan: ntext("treatment_plan"),
	culturalFit: nvarchar("cultural_fit", { length: 4000 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_952ec50984d30c44150e00eaab2"}),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_868d7c29916f9294f7296b7c74c"
	}),
	foreignKey({
		columns: [table.counselorId],
		foreignColumns: [users.id],
		name: "FK_92734a98420aefe71e7ca0450a1"
	}),
	index("IDX_48a1a06918f7ce13d5fc8578b8").on(table.clientId, table.createdAt),
]);
