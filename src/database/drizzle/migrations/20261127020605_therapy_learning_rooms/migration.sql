CREATE TABLE [session_recordings] (
	[id] nvarchar(64),
	[room_id] nvarchar(64) NOT NULL,
	[call_id] nvarchar(64) NOT NULL,
	[uploaded_by] nvarchar(64) NOT NULL,
	[mime] nvarchar(64) NOT NULL,
	[audio] varbinary(max) NOT NULL,
	[duration_seconds] int NOT NULL,
	[created_at] datetime2(7) NOT NULL CONSTRAINT [session_recordings_created_at_default] DEFAULT (sysutcdatetime()),
	CONSTRAINT [PK_session_recordings] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [session_rooms] (
	[id] nvarchar(64),
	[therapy_session_id] nvarchar(64) NOT NULL,
	[enrollment_id] nvarchar(64),
	[chat_thread_id] nvarchar(64) NOT NULL,
	[closed_at] datetime2(7),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [session_rooms_created_at_default] DEFAULT (sysutcdatetime()),
	CONSTRAINT [PK_session_rooms] PRIMARY KEY([id])
);
--> statement-breakpoint
ALTER TABLE [session_recordings] ADD CONSTRAINT [FK_recording_room] FOREIGN KEY ([room_id]) REFERENCES [session_rooms]([id]);--> statement-breakpoint
ALTER TABLE [session_rooms] ADD CONSTRAINT [FK_room_appointment] FOREIGN KEY ([therapy_session_id]) REFERENCES [therapy_sessions]([id]);--> statement-breakpoint
ALTER TABLE [session_rooms] ADD CONSTRAINT [FK_room_thread] FOREIGN KEY ([chat_thread_id]) REFERENCES [chat_threads]([id]);--> statement-breakpoint
ALTER TABLE [session_rooms] ADD CONSTRAINT [FK_room_enrollment] FOREIGN KEY ([enrollment_id]) REFERENCES [enrollments]([id]);--> statement-breakpoint
CREATE UNIQUE INDEX [UQ_session_rooms_appointment] ON [session_rooms] ([therapy_session_id]);--> statement-breakpoint
CREATE UNIQUE INDEX [UQ_session_rooms_thread] ON [session_rooms] ([chat_thread_id]);