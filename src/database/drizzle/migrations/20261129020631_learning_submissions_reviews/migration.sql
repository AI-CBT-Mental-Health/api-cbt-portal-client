CREATE TABLE [exercise_files] (
	[id] nvarchar(64),
	[exercise_id] nvarchar(64) NOT NULL,
	[owner_id] nvarchar(64) NOT NULL,
	[name] nvarchar(255) NOT NULL,
	[mime] nvarchar(150) NOT NULL,
	[size] int NOT NULL,
	[content] varbinary(max) NOT NULL,
	[created_at] datetime2(7) NOT NULL CONSTRAINT [exercise_files_created_at_default] DEFAULT (sysutcdatetime()),
	CONSTRAINT [exercise_files_pkey] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [exercise_rubrics] (
	[exercise_id] nvarchar(64),
	[criteria] ntext NOT NULL,
	CONSTRAINT [exercise_rubrics_pkey] PRIMARY KEY([exercise_id])
);
--> statement-breakpoint
CREATE TABLE [exercise_versions] (
	[id] nvarchar(64),
	[exercise_id] nvarchar(64) NOT NULL,
	[version] int NOT NULL,
	[answer] ntext NOT NULL,
	[review] ntext,
	[submitted_at] datetime2(7) NOT NULL CONSTRAINT [exercise_versions_submitted_at_default] DEFAULT (sysutcdatetime()),
	CONSTRAINT [exercise_versions_pkey] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [learning_progress] (
	[client_id] nvarchar(64),
	[course_id] nvarchar(64),
	[session_number] int,
	[material_id] nvarchar(500),
	[position] int NOT NULL CONSTRAINT [learning_progress_position_default] DEFAULT ((0)),
	[viewed] int NOT NULL CONSTRAINT [learning_progress_viewed_default] DEFAULT ((0)),
	CONSTRAINT [learning_progress_pkey] PRIMARY KEY([client_id],[course_id],[session_number],[material_id])
);
