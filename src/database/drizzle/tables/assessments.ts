/**
 * Danh giá lâm sàng — schema Drizzle (domain `assessments`).
 *
 * SINH TỰ ĐỘNG bởi `drizzle-kit pull` (introspect MSSQL), sau đó tách theo
 * domain. Không sửa tay tên cột hay constraint — mọi thứ khớp 1-1 với DB.
 *
 * Nguồn: `drizzle-kit pull` trên DB `cbt_portal` (schema `dbo`).
 * Regenerate: `npm run db:pull` (xem `drizzle.config.ts`).
 */

import { mssqlTable, nvarchar, datetime2, int, ntext, bit, primaryKey, foreignKey, index, uniqueIndex, check } from 'drizzle-orm/mssql-core';
import { sql } from 'drizzle-orm';
import { users } from './identity.js';

/**
 * Lịch sử đánh giá ban đầu — chỉ ghi thêm, không sửa.
 *
 * `client_intakes` giữ ảnh chụp hiện tại (một dòng/client) để matcher và màn
 * hình duyệt đọc nhanh; bảng này giữ NGUYÊN VĂN từng lần nộp để truy vết.
 * Không có UPDATE/DELETE: một bản đánh giá đã nộp là bằng chứng lâm sàng.
 */
export const intakeVersions = mssqlTable("intake_versions", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	intakeText: nvarchar("intake_text", { length: 4000 }).notNull(),
	safetyAnswer: nvarchar("safety_answer", { length: 16 }).notNull(),
	consentRecordedAt: datetime2("consent_recorded_at", { mode: 'string', precision: 7 }).notNull(),
	/** Formulation 5P đã validate + overlay an toàn, dạng JSON. */
	formulation: ntext().notNull(),
	/**
	 * Nhóm tuổi chỉ đến từ nguồn tin cậy phía server. NULL = chưa biết,
	 * KHÔNG suy ra từ tuổi hay nội dung câu chuyện.
	 */
	ageGroup: nvarchar("age_group", { length: 32 }),
	completedAt: datetime2("completed_at", { mode: 'string', precision: 7 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_intake_versions" }),
	foreignKey({ columns: [table.clientId], foreignColumns: [users.id], name: "FK_intake_versions_client" }),
	index("IDX_intake_versions_client_created").on(table.clientId, table.createdAt),
check("CK_intake_versions_safety", sql`([safety_answer]='no' OR [safety_answer]='yes' OR [safety_answer]='unsure')`),]);

/**
 * Một lần chạy gợi ý chuyên gia cho một version intake.
 *
 * `superseded` = đã có intake mới hơn, kết quả cũ không còn là gợi ý hiện
 * hành. Bảng chỉ giữ trạng thái; danh sách chuyên gia nằm ở
 * `recommendation_choices`.
 */
export const recommendationRuns = mssqlTable("recommendation_runs", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	intakeVersionId: nvarchar("intake_version_id", { length: 64 }).notNull(),
	status: nvarchar({ length: 16 }).notNull(),
	/** Mảng chuyên môn cần bổ sung, dạng JSON text. */
	specialtyNeeded: ntext("specialty_needed"),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_recommendation_runs" }),
	foreignKey({ columns: [table.clientId], foreignColumns: [users.id], name: "FK_recommendation_runs_client" }),
	foreignKey({ columns: [table.intakeVersionId], foreignColumns: [intakeVersions.id], name: "FK_recommendation_runs_intake" }),
	index("IDX_recommendation_runs_client_created").on(table.clientId, table.createdAt),
check("CK_recommendation_runs_status", sql`([status]='ready' OR [status]='no_match' OR [status]='failed' OR [status]='superseded')`),]);

/**
 * Chuyên gia được gợi ý trong một run, kèm lý do và ảnh chụp hồ sơ lúc chọn.
 *
 * `profile_snapshot` là JSON text: hồ sơ chuyên gia có thể đổi về sau, nhưng
 * lý do gợi ý phải luôn đọc được theo đúng dữ kiện đã dùng khi chọn.
 */
export const recommendationChoices = mssqlTable("recommendation_choices", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	runId: nvarchar("run_id", { length: 64 }).notNull(),
	counselorId: nvarchar("counselor_id", { length: 64 }).notNull(),
	rank: int().notNull(),
	explanation: nvarchar({ length: 2000 }).notNull(),
	profileSnapshot: ntext("profile_snapshot").notNull(),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_recommendation_choices" }),
	foreignKey({ columns: [table.runId], foreignColumns: [recommendationRuns.id], name: "FK_recommendation_choices_run" }),
	foreignKey({ columns: [table.counselorId], foreignColumns: [users.id], name: "FK_recommendation_choices_counselor" }),
	uniqueIndex("UX_recommendation_choices_run_rank").on(table.runId, table.rank),
	uniqueIndex("UX_recommendation_choices_run_counselor").on(table.runId, table.counselorId),
check("CK_recommendation_choices_rank", sql`([rank]>=(1) AND [rank]<=(3))`),]);

/**
 * Kết quả đánh giá ban đầu của client (wizard `/client/intake`).
 *
 * Trước đây wizard chỉ ghi vào `sessionStorage`: đóng tab là mất, không
 * audit được, và matcher server-side không đọc được nên phải nhận điểm qua
 * query string. Bảng này là nguồn chân lý cho cả matcher lẫn màn hình duyệt
 * của supervisor.
 *
 * Một client = một dòng (upsert theo `clientId`). Lịch sử điểm số theo thời
 * gian đã có sẵn ở `phq9_assessments` / `gad7_assessments` — không nhân bản.
 *
 * ## Luồng 5P — formulation thay cho PHQ-9 bắt buộc
 *
 * Wizard nay thu thập CÂU CHUYỆN tự do (`intake_text`) thay vì 9 câu PHQ-9.
 * Server sinh `formulation` (JSON 5P) bằng AI rồi lưu ở đây.
 *
 * - `phq9_score` / `phq9_severity` **NULLABLE**: client không còn làm PHQ-9
 *   trong wizard nên không có điểm. Ghi `0` sẽ là dữ liệu bịa — mức độ
 *   "minimal" giả là thông tin lâm sàng sai. Client có PHQ-9 riêng vẫn nằm
 *   ở `phq9_assessments`; cột này chỉ giữ kết quả của wizard.
 * - `safety_answer` — câu trả lời của client về nguy cơ tự hại. Đây là dữ
 *   liệu CHẤT LƯỢNG CAO hơn phần AI suy luận: `yes` nâng mức rủi ro lên
 *   `high` + `immediateDanger`, `unsure` để mức `unknown` (không tự hạ xuống
 *   `low`).
 * - `formulation` — JSON 5P do server sinh, KHÔNG BAO GIỜ nhận từ client.
 */
export const clientIntakes = mssqlTable("client_intakes", {
	id: nvarchar({ length: 64 }).notNull(),
	createdAt: datetime2("created_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	updatedAt: datetime2("updated_at", { mode: 'string', precision: 7 }).default(sql`getdate()`).notNull(),
	deletedAt: datetime2("deleted_at", { mode: 'string', precision: 7 }),
	clientId: nvarchar("client_id", { length: 64 }).notNull(),
	/**
	 * Trỏ tới bản ghi lịch sử trong `intake_versions`.
	 *
	 * NULLABLE: dòng cũ chưa có version hợp lệ (migration chỉ backfill dòng
	 * 5P hợp lệ) hoặc dòng đã xoá mềm. `id` của bảng này giữ ổn định theo
	 * client nên FK phía connection_request vẫn đọc được.
	 */
	versionId: nvarchar("version_id", { length: 64 }),
	intakeText: nvarchar("intake_text", { length: 4000 }),
	ageGroup: nvarchar("age_group", { length: 32 }),
	/**
	 * Câu trả lời của client về an toàn: `no` | `yes` | `unsure`.
	 * NULL cho dòng cũ (trước luồng 5P) — không suy diễn từ dữ liệu cũ.
	 */
	safetyAnswer: nvarchar("safety_answer", { length: 16 }),
	/** Thời điểm client đồng ý chia sẻ thông tin với chuyên gia. */
	consentRecordedAt: datetime2("consent_recorded_at", { mode: 'string', precision: 7 }),
	/**
	 * Formulation 5P dạng JSON — do AI sinh ở server, không nhận từ client.
	 *
	 * NULL = chưa có formulation (dòng cũ, hoặc lần ghi trước khi AI có).
	 */
	formulation: ntext("formulation"),
	/**
	 * Non-null = client đã hoàn tất đánh giá. Đây là cờ thật mà `IntakeGuard`
	 * và luồng mở chat giám sát kiểm tra, thay cho proxy `profile.phq9Score`.
	 */
	completedAt: datetime2("completed_at", { mode: 'string', precision: 7 }),
}, (table) => [
	primaryKey({ columns: [table.id], name: "PK_client_intakes" }),
	foreignKey({
		columns: [table.clientId],
		foreignColumns: [users.id],
		name: "FK_client_intakes_client"
	}),
	foreignKey({ columns: [table.versionId], foreignColumns: [intakeVersions.id], name: "FK_client_intakes_version" }),
	uniqueIndex("UX_client_intakes_client_id").on(table.clientId),
index("IDX_client_intakes_client").on(table.clientId),
check("CK_ci_safety_answer", sql`([safety_answer] IS NULL OR [safety_answer]='no' OR [safety_answer]='yes' OR [safety_answer]='unsure')`),]);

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
