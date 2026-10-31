CREATE TABLE [session_reviews] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [session_reviews_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [session_reviews_updated_at_default] DEFAULT (getdate()),
	[client_id] nvarchar(64) NOT NULL,
	[curriculum_id] nvarchar(64) NOT NULL,
	[session_number] int NOT NULL,
	[card] ntext NOT NULL,
	[due_at] datetime2(7) NOT NULL,
	[last_review_at] datetime2(7),
	[reps] int NOT NULL CONSTRAINT [session_reviews_reps_default] DEFAULT ((0)),
	[lapses] int NOT NULL CONSTRAINT [session_reviews_lapses_default] DEFAULT ((0)),
	[last_grade] nvarchar(8),
	CONSTRAINT [PK_session_reviews] PRIMARY KEY([id]),
	CONSTRAINT [CK_sr_grade] CHECK (([last_grade] IS NULL OR [last_grade]='again' OR [last_grade]='hard' OR [last_grade]='good' OR [last_grade]='easy'))
);
--> statement-breakpoint
ALTER TABLE [curriculum_sessions] ADD [lesson_plan] ntext;--> statement-breakpoint
ALTER TABLE [curriculum_sessions] ADD [materials] ntext;--> statement-breakpoint
ALTER TABLE [session_reviews] ADD CONSTRAINT [FK_session_reviews_client] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [session_reviews] ADD CONSTRAINT [FK_session_reviews_curriculum] FOREIGN KEY ([curriculum_id]) REFERENCES [treatment_curricula]([id]);--> statement-breakpoint
CREATE UNIQUE INDEX [UQ_session_reviews_client_session] ON [session_reviews] ([client_id],[curriculum_id],[session_number]);--> statement-breakpoint
CREATE INDEX [IDX_session_reviews_due] ON [session_reviews] ([client_id],[due_at]);