CREATE TABLE [ai_usage_ledger] (
	[reservation_id] nvarchar(160),
	[feature] nvarchar(100) NOT NULL,
	[user_id] nvarchar(64),
	[model] nvarchar(100),
	[reserved_vnd] int NOT NULL,
	[charged_vnd] int NOT NULL,
	[estimated] bit NOT NULL,
	[status] nvarchar(24) NOT NULL,
	[created_at] datetime2(7) NOT NULL CONSTRAINT [ai_usage_ledger_created_at_default] DEFAULT (sysutcdatetime()),
	CONSTRAINT [ai_usage_ledger_pkey] PRIMARY KEY([reservation_id])
);
