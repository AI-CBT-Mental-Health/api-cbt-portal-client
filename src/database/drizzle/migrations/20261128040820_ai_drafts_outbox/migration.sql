CREATE TABLE [ai_draft_versions] (
	[id] nvarchar(64),
	[draft_id] nvarchar(64) NOT NULL,
	[version] int NOT NULL,
	[actor_id] nvarchar(64) NOT NULL,
	[content] ntext NOT NULL,
	[status] nvarchar(24) NOT NULL,
	[created_at] datetime2(7) NOT NULL CONSTRAINT [ai_draft_versions_created_at_default] DEFAULT (sysutcdatetime()),
	CONSTRAINT [ai_draft_versions_pkey] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [ai_drafts] (
	[id] nvarchar(64),
	[actor_id] nvarchar(64) NOT NULL,
	[client_id] nvarchar(64) NOT NULL,
	[session_id] nvarchar(64) NOT NULL,
	[version] int NOT NULL CONSTRAINT [ai_drafts_version_default] DEFAULT ((1)),
	[status] nvarchar(24) NOT NULL CONSTRAINT [ai_drafts_status_default] DEFAULT ('draft'),
	[generated_content] ntext NOT NULL,
	[content] ntext NOT NULL,
	[approved_by] nvarchar(64),
	[approved_at] datetime2(7),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [ai_drafts_created_at_default] DEFAULT (sysutcdatetime()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [ai_drafts_updated_at_default] DEFAULT (sysutcdatetime()),
	CONSTRAINT [ai_drafts_pkey] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [outbox_events] (
	[id] nvarchar(64),
	[event_type] nvarchar(100) NOT NULL,
	[aggregate_id] nvarchar(64) NOT NULL,
	[actor_id] nvarchar(64) NOT NULL,
	[status] nvarchar(24) NOT NULL CONSTRAINT [outbox_events_status_default] DEFAULT ('pending'),
	[attempts] int NOT NULL CONSTRAINT [outbox_events_attempts_default] DEFAULT ((0)),
	[claim_token] nvarchar(64),
	[lease_expires_at] datetime2(7),
	[next_attempt_at] datetime2(7),
	[last_error] nvarchar(100),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [outbox_events_created_at_default] DEFAULT (sysutcdatetime()),
	CONSTRAINT [outbox_events_pkey] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [outbox_receipts] (
	[event_id] nvarchar(64),
	[completed_at] datetime2(7) NOT NULL CONSTRAINT [outbox_receipts_completed_at_default] DEFAULT (sysutcdatetime()),
	CONSTRAINT [outbox_receipts_pkey] PRIMARY KEY([event_id])
);
--> statement-breakpoint
CREATE INDEX [IX_ai_drafts_session] ON [ai_drafts] ([session_id],[actor_id]);--> statement-breakpoint
CREATE INDEX [IX_outbox_pending] ON [outbox_events] ([status],[next_attempt_at]);