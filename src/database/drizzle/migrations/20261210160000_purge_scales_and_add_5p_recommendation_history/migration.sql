CREATE TABLE [intake_versions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [intake_versions_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [intake_versions_updated_at_default] DEFAULT (getdate()),
	[client_id] nvarchar(64) NOT NULL,
	[intake_text] nvarchar(4000) NOT NULL,
	[safety_answer] nvarchar(16) NOT NULL,
	[consent_recorded_at] datetime2(7) NOT NULL,
	[formulation] ntext NOT NULL,
	[age_group] nvarchar(32),
	[completed_at] datetime2(7),
	CONSTRAINT [PK_intake_versions] PRIMARY KEY([id]),
	CONSTRAINT [CK_intake_versions_safety] CHECK (([safety_answer]='no' OR [safety_answer]='yes' OR [safety_answer]='unsure'))
);
--> statement-breakpoint
CREATE TABLE [recommendation_choices] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [recommendation_choices_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [recommendation_choices_updated_at_default] DEFAULT (getdate()),
	[run_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64) NOT NULL,
	[rank] int NOT NULL,
	[explanation] nvarchar(2000) NOT NULL,
	[profile_snapshot] ntext NOT NULL,
	CONSTRAINT [PK_recommendation_choices] PRIMARY KEY([id]),
	CONSTRAINT [CK_recommendation_choices_rank] CHECK (([rank]>=(1) AND [rank]<=(3)))
);
--> statement-breakpoint
CREATE TABLE [recommendation_runs] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [recommendation_runs_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [recommendation_runs_updated_at_default] DEFAULT (getdate()),
	[client_id] nvarchar(64) NOT NULL,
	[intake_version_id] nvarchar(64) NOT NULL,
	[status] nvarchar(16) NOT NULL,
	[specialty_needed] ntext,
	CONSTRAINT [PK_recommendation_runs] PRIMARY KEY([id]),
	CONSTRAINT [CK_recommendation_runs_status] CHECK (([status]='ready' OR [status]='no_match' OR [status]='failed' OR [status]='superseded'))
);
--> statement-breakpoint
ALTER TABLE [gad7_responses] DROP CONSTRAINT [FK_e7a644dbc36e19abab745d12076];
--> statement-breakpoint
ALTER TABLE [phq9_responses] DROP CONSTRAINT [FK_71a6c2258b4574ef32567153af9];
--> statement-breakpoint
DROP TABLE [gad7_assessments];--> statement-breakpoint
DROP TABLE [gad7_responses];--> statement-breakpoint
DROP TABLE [phq9_assessments];--> statement-breakpoint
DROP TABLE [phq9_responses];--> statement-breakpoint
ALTER TABLE [client_profiles] DROP CONSTRAINT [CK_client_profiles_sev];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP CONSTRAINT [CK_ci_phq9_score];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP CONSTRAINT [CK_ci_phq9_sev];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP CONSTRAINT [CK_ci_gad7_score];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP CONSTRAINT [client_intakes_phq9_crisis_default];--> statement-breakpoint
ALTER TABLE [connection_requests] ADD [recommendation_run_id] nvarchar(64);--> statement-breakpoint
ALTER TABLE [connection_requests] ADD [intake_version_id] nvarchar(64);--> statement-breakpoint
ALTER TABLE [client_intakes] ADD [version_id] nvarchar(64);--> statement-breakpoint
ALTER TABLE [client_intakes] ADD CONSTRAINT [FK_client_intakes_version] FOREIGN KEY ([version_id]) REFERENCES [intake_versions]([id]);--> statement-breakpoint
ALTER TABLE [intake_versions] ADD CONSTRAINT [FK_intake_versions_client] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [recommendation_choices] ADD CONSTRAINT [FK_recommendation_choices_run] FOREIGN KEY ([run_id]) REFERENCES [recommendation_runs]([id]);--> statement-breakpoint
ALTER TABLE [recommendation_choices] ADD CONSTRAINT [FK_recommendation_choices_counselor] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [recommendation_runs] ADD CONSTRAINT [FK_recommendation_runs_client] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [recommendation_runs] ADD CONSTRAINT [FK_recommendation_runs_intake] FOREIGN KEY ([intake_version_id]) REFERENCES [intake_versions]([id]);--> statement-breakpoint
CREATE INDEX [IDX_intake_versions_client_created] ON [intake_versions] ([client_id],[created_at]);--> statement-breakpoint
CREATE UNIQUE INDEX [UX_recommendation_choices_run_rank] ON [recommendation_choices] ([run_id],[rank]);--> statement-breakpoint
CREATE UNIQUE INDEX [UX_recommendation_choices_run_counselor] ON [recommendation_choices] ([run_id],[counselor_id]);--> statement-breakpoint
CREATE INDEX [IDX_recommendation_runs_client_created] ON [recommendation_runs] ([client_id],[created_at]);--> statement-breakpoint
ALTER TABLE [client_intakes] DROP COLUMN [phq9_score];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP COLUMN [phq9_severity];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP COLUMN [phq9_crisis];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP COLUMN [gad7_score];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP COLUMN [broad_goal];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP COLUMN [operational_goals];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP COLUMN [lifestyle];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP COLUMN [suitability];--> statement-breakpoint
ALTER TABLE [client_profiles] DROP COLUMN [phq9_score];--> statement-breakpoint
ALTER TABLE [client_profiles] DROP COLUMN [severity];
--> statement-breakpoint
INSERT INTO [intake_versions] ([id], [client_id], [intake_text], [safety_answer], [consent_recorded_at], [formulation], [age_group], [completed_at], [created_at], [updated_at])
SELECT CONVERT(nvarchar(64), NEWID()), [client_id], [intake_text], [safety_answer], [consent_recorded_at], [formulation], [age_group], [completed_at], ISNULL([created_at], getdate()), ISNULL([updated_at], getdate())
FROM [client_intakes]
WHERE [formulation] IS NOT NULL
	AND [safety_answer] IN ('no', 'yes', 'unsure')
	AND [intake_text] IS NOT NULL
	AND [consent_recorded_at] IS NOT NULL
	AND [completed_at] IS NOT NULL
	AND [deleted_at] IS NULL;--> statement-breakpoint
UPDATE [client_intakes] SET [version_id] = (
	SELECT TOP (1) [v].[id]
	FROM [intake_versions] AS [v]
	WHERE [v].[client_id] = [client_intakes].[client_id]
	ORDER BY [v].[completed_at] DESC, [v].[created_at] DESC
)
WHERE [version_id] IS NULL
	AND [formulation] IS NOT NULL
	AND [deleted_at] IS NULL;--> statement-breakpoint
UPDATE [connection_requests] SET [recommendation_run_id] = NULL, [intake_version_id] = NULL;
