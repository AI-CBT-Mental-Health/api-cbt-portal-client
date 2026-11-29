CREATE TABLE [dbo].[chat_voice_files] (
  [id] nvarchar(64) NOT NULL,
  [thread_id] nvarchar(64) NOT NULL,
  [owner_id] nvarchar(64) NOT NULL,
  [mime] nvarchar(128) NOT NULL,
  [content] varbinary(max) NOT NULL,
  [created_at] datetime2(7) NOT NULL DEFAULT getdate(),
  CONSTRAINT [PK_chat_voice_files] PRIMARY KEY ([id]),
  CONSTRAINT [FK_chat_voice_thread] FOREIGN KEY ([thread_id]) REFERENCES [dbo].[chat_threads] ([id]) ON DELETE CASCADE
);
