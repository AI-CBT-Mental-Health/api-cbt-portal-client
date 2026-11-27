CREATE TABLE [session_calls] (
	[id] nvarchar(64),
	[room_id] nvarchar(64) NOT NULL,
	[started_at] datetime2(7) NOT NULL,
	[ended_at] datetime2(7),
	CONSTRAINT [PK_session_calls] PRIMARY KEY([id])
);
--> statement-breakpoint
ALTER TABLE [session_calls] ADD CONSTRAINT [FK_call_room] FOREIGN KEY ([room_id]) REFERENCES [session_rooms]([id]);