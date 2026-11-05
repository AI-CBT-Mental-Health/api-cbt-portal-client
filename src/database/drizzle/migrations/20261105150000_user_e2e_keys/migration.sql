-- Khoá E2E dùng chung cho client và bác sĩ.
--
-- `counselor_keys` (domain identity) giữ nguyên cho tương thích; bảng mới
-- `user_e2e_keys` là nguồn sự thật cho cả hai vai trò.
--
-- Unique index lọc theo `deleted_at IS NULL` ⇒ mỗi user có nhiều nhất MỘT
-- key active, nhưng xoay khoá (soft-delete row cũ) vẫn hợp lệ.
CREATE TABLE [user_e2e_keys] (
	[id] nvarchar(64) NOT NULL,
	[created_at] datetime2(7) NOT NULL CONSTRAINT [user_e2e_keys_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [user_e2e_keys_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[public_key] varbinary(32) NOT NULL,
	[signing_public_key] varbinary(32) NOT NULL,
	[key_creation] datetime2(7) NOT NULL,
	[recovery_hash] varbinary(32) NOT NULL,
	[rotated_at] datetime2(7),
	[rotation_reason] nvarchar(64),
	CONSTRAINT [PK_1f0d6a4c8b7e5d3a2c9b0e4f1a6d] PRIMARY KEY ([id])
);--> statement-breakpoint
CREATE UNIQUE INDEX [UX_user_e2e_keys_user_active] ON [user_e2e_keys] ([user_id]) WHERE ([deleted_at] IS NULL);--> statement-breakpoint
CREATE INDEX [IDX_user_e2e_keys_user] ON [user_e2e_keys] ([user_id]);--> statement-breakpoint
-- Mang cac key dang active cua counselor sang bang chung.
-- Chi copy row CHUA soft-delete (deleted_at IS NULL) va gan id moi de tranh
-- trung `id` voi bang goc.
INSERT INTO [user_e2e_keys] ([id], [created_at], [updated_at], [deleted_at], [user_id], [public_key], [signing_public_key], [key_creation], [recovery_hash], [rotated_at], [rotation_reason])
SELECT CONCAT('uek-', RIGHT(CONVERT(nvarchar(36), NEWID()), 8), '-', LEFT(CONVERT(nvarchar(36), NEWID()), 8)), [created_at], [updated_at], NULL, [counselor_id], [public_key], [signing_public_key], [key_creation], [recovery_hash], [rotated_at], [rotation_reason]
FROM [counselor_keys]
WHERE [deleted_at] IS NULL;--> statement-breakpoint
-- Unique index cu cua `counselor_keys` chan xoay khoa (soft-delete row cu
-- van con trong index) -> thay bang index loc theo `deleted_at IS NULL`.
DROP INDEX [UX_counselor_keys_counselor_id] ON [counselor_keys];--> statement-breakpoint
CREATE UNIQUE INDEX [UX_counselor_keys_counselor_active] ON [counselor_keys] ([counselor_id]) WHERE ([deleted_at] IS NULL);--> statement-breakpoint
-- Chu ky Ed25519 cho envelope (64 bytes) + ciphertext khong con gioi han 8000 byte.
ALTER TABLE [chat_messages] ADD [signature] varbinary(64);--> statement-breakpoint
ALTER TABLE [chat_messages] ALTER COLUMN [ciphertext] varbinary(max);--> statement-breakpoint
ALTER TABLE [user_e2e_keys] ADD CONSTRAINT [FK_3c7b9e5d1a2f4c6b8d0e3f5a7b9c] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);
