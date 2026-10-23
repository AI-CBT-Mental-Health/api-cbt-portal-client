-- Tạo schema `archive` + 8 bảng mirror bảng gốc (không FK, tránh cycle).
--
-- ## Vì sao viết tay thay vì để `drizzle-kit generate` sinh
--
-- `drizzle-kit generate` (dialect mssql, rc.5) sinh ra 2 vấn đề:
--
-- 1. **Thiếu `NOT NULL` cho composite PK.** Bản sinh ra: `[original_id] nvarchar(64)`
--    — không có `NOT NULL`, trong khi schema TypeScript khai báo `.notNull()`.
--    MSSQL yêu cầu cột PK phải `NOT NULL` → `CREATE TABLE` fail.
--
-- 2. **Thiếu `CREATE INDEX`.** Bản sinh ra không có index cho `IX_arc_*`
--    dù `tables/archive.ts` khai báo 14 index. dialect mssql của
--    drizzle-kit rc.5 chưa sinh index ra SQL migration → phải viết tay.
--
-- Ngoài ra bản sinh ra còn kèm hàng loạt `ALTER TABLE ... DROP CONSTRAINT [DF_*]`
-- cho các bảng `dbo` đã tồn tại (do snapshot baseline lấy tên constraint
-- `DF_xxx` từ DB còn schema TS khai báo default không kèm tên) — những
-- lệnh này **không thuộc phạm vi migration này** nên đã bị loại bỏ.
--
-- Tham chiếu schema TS: `src/database/drizzle/tables/archive.ts`
CREATE SCHEMA [archive];
--> statement-breakpoint
CREATE TABLE [archive].[alerts] (
	[original_id] nvarchar(64) NOT NULL,
	[original_created_at] datetime2(7) NOT NULL,
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [alerts_archived_at_default] DEFAULT (sysutcdatetime()),
	[client_id] nvarchar(64),
	[counselor_id] nvarchar(64),
	[severity] nvarchar(16),
	[type] nvarchar(32),
	[title] nvarchar(500),
	[description] nvarchar(2000),
	[triggered_at] datetime2(7),
	[status] nvarchar(20),
	[assigned_to] nvarchar(64),
	[resolution_notes] nvarchar(2000),
	[resolved_at] datetime2(7),
	CONSTRAINT [PK_arc_alerts] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[audit_logs] (
	[original_id] nvarchar(64) NOT NULL,
	[original_created_at] datetime2(7) NOT NULL,
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [audit_logs_archived_at_default] DEFAULT (sysutcdatetime()),
	[actor_id] nvarchar(64),
	[action] nvarchar(64),
	[entity] nvarchar(64),
	[entity_id] nvarchar(64),
	[metadata] nvarchar(max),
	[ip_address] nvarchar(64),
	[user_agent] nvarchar(500),
	CONSTRAINT [PK_arc_audit_logs] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[chat_messages] (
	[original_id] nvarchar(64) NOT NULL,
	[original_created_at] datetime2(7) NOT NULL,
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [chat_messages_archived_at_default] DEFAULT (sysutcdatetime()),
	[thread_id] nvarchar(64),
	[sender_id] nvarchar(64),
	[sender_role] nvarchar(16),
	[body] nvarchar(4000),
	[client_message_id] nvarchar(64),
	[read_at] datetime2(7),
	[ciphertext] varbinary(8000),
	[nonce] varbinary(24),
	[sender_pubkey_id] nvarchar(64),
	CONSTRAINT [PK_arc_chat_messages] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[chat_threads] (
	[original_id] nvarchar(64) NOT NULL,
	[original_created_at] datetime2(7) NOT NULL,
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [chat_threads_archived_at_default] DEFAULT (sysutcdatetime()),
	[client_id] nvarchar(64),
	[counselor_id] nvarchar(64),
	[client_alias] nvarchar(16),
	[last_message_at] datetime2(7),
	[client_unread_count] int,
	[counselor_unread_count] int,
	[original_archived_at] datetime2(7),
	CONSTRAINT [PK_arc_chat_threads] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[connection_requests] (
	[original_id] nvarchar(64) NOT NULL,
	[original_created_at] datetime2(7) NOT NULL,
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [connection_requests_archived_at_default] DEFAULT (sysutcdatetime()),
	[client_id] nvarchar(64),
	[counselor_id] nvarchar(64),
	[status] nvarchar(20),
	[message] nvarchar(1000),
	[proposed_at] datetime2(7),
	[responded_at] datetime2(7),
	[decline_reason] nvarchar(500),
	[session_id] nvarchar(64),
	[race_group_id] nvarchar(64),
	[race_expires_at] datetime2(7),
	[race_position] int,
	CONSTRAINT [PK_arc_connection_requests] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[notification_logs] (
	[original_id] nvarchar(64) NOT NULL,
	[original_created_at] datetime2(7) NOT NULL,
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [notification_logs_archived_at_default] DEFAULT (sysutcdatetime()),
	[user_id] nvarchar(64),
	[event_type] nvarchar(64),
	[channel] nvarchar(16),
	[status] nvarchar(16),
	[provider_id] nvarchar(256),
	[error_message] nvarchar(1000),
	[sent_at] datetime2(7),
	[delivered_at] datetime2(7),
	CONSTRAINT [PK_arc_notification_logs] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[refresh_tokens] (
	[original_id] nvarchar(64) NOT NULL,
	[original_created_at] datetime2(7) NOT NULL,
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [refresh_tokens_archived_at_default] DEFAULT (sysutcdatetime()),
	[user_id] nvarchar(64),
	[token_hash] nvarchar(128),
	[expires_at] datetime2(7),
	[revoked_at] datetime2(7),
	[user_agent] nvarchar(500),
	[ip_address] nvarchar(64),
	CONSTRAINT [PK_arc_refresh_tokens] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[therapy_sessions] (
	[original_id] nvarchar(64) NOT NULL,
	[original_created_at] datetime2(7) NOT NULL,
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [therapy_sessions_archived_at_default] DEFAULT (sysutcdatetime()),
	[client_id] nvarchar(64),
	[client_name] nvarchar(255),
	[counselor_id] nvarchar(64),
	[course_id] nvarchar(64),
	[session_number] int,
	[title] nvarchar(500),
	[scheduled_at] datetime2(7),
	[duration_min] int,
	[status] nvarchar(20),
	[type] nvarchar(20),
	[video_url] nvarchar(500),
	[notes] nvarchar(4000),
	[recurring_rule_id] nvarchar(64),
	CONSTRAINT [PK_arc_therapy_sessions] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE INDEX [IX_arc_al_entity] ON [archive].[audit_logs] ([entity], [entity_id]);
--> statement-breakpoint
CREATE INDEX [IX_arc_al_actor] ON [archive].[audit_logs] ([actor_id], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_ale_client] ON [archive].[alerts] ([client_id], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_ale_status] ON [archive].[alerts] ([status], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_cm_thread] ON [archive].[chat_messages] ([thread_id], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_cm_sender] ON [archive].[chat_messages] ([sender_id]);
--> statement-breakpoint
CREATE INDEX [IX_arc_ct_client] ON [archive].[chat_threads] ([client_id], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_ct_counselor] ON [archive].[chat_threads] ([counselor_id], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_cr_client] ON [archive].[connection_requests] ([client_id], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_cr_counselor] ON [archive].[connection_requests] ([counselor_id], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_nl_user] ON [archive].[notification_logs] ([user_id], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_rt_user] ON [archive].[refresh_tokens] ([user_id], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_ts_client] ON [archive].[therapy_sessions] ([client_id], [original_created_at]);
--> statement-breakpoint
CREATE INDEX [IX_arc_ts_counselor] ON [archive].[therapy_sessions] ([counselor_id], [original_created_at]);
