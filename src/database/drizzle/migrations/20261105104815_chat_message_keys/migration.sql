-- Multi-recipient E2E envelope — bảng wrap khoá nội dung theo người nhận.
--
-- Mô hình: sender sinh CK (32 bytes) ngẫu nhiên cho MỖI tin nhắn, mã hoá
-- plaintext 1 lần bằng CK. Với mỗi người nhận (2 thành viên + supervisor
-- được phân công), sender derive 1 wrapping key (X25519 ECDH + HKDF
-- `cbt-chat/v1/wrap`, salt = threadId) rồi mã hoá CK bằng wrapping key đó.
--
-- Server KHÔNG có private key ⇒ KHÔNG derive được CK. `GET
-- /chat/messages/:id/wraps` chỉ trả wrap của chính người gọi.
CREATE TABLE [chat_message_keys] (
	[id] nvarchar(64) NOT NULL,
    [created_at] datetime2(7) NOT NULL CONSTRAINT [chat_message_keys_created_at_default] DEFAULT (getdate()),
	[message_id] nvarchar(64) NOT NULL,
	[recipient_user_id] nvarchar(64) NOT NULL,
	[recipient_pubkey_id] nvarchar(64) NOT NULL,
	[ephemeral_pubkey] varbinary(32) NOT NULL,
	[nonce] varbinary(24) NOT NULL,
	[wrapped_key] varbinary(80) NOT NULL,
    CONSTRAINT [PK_cmk_7a1f2b3c4d5e6f708192a3b4c] PRIMARY KEY ([id])
);--> statement-breakpoint
ALTER TABLE [chat_message_keys] ADD CONSTRAINT [FK_cmk_message] FOREIGN KEY ([message_id]) REFERENCES [chat_messages]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [chat_message_keys] ADD CONSTRAINT [FK_cmk_recipient] FOREIGN KEY ([recipient_user_id]) REFERENCES [users]([id]);--> statement-breakpoint
CREATE INDEX [IDX_cmk_message] ON [chat_message_keys] ([message_id]);--> statement-breakpoint
CREATE INDEX [IDX_cmk_recipient] ON [chat_message_keys] ([recipient_user_id]);--> statement-breakpoint
CREATE UNIQUE INDEX [UX_cmk_message_recipient] ON [chat_message_keys] ([message_id],[recipient_user_id]);--> statement-breakpoint
-- Thời điểm user chấp nhận công bố giám sát/escrow (mảng E2E).
-- NULL = chưa chấp nhận → FE hiện màn hình công bố trước lần chat mã hoá
-- đầu-cuối đầu tiên. Chấp nhận 1 lần → không hiện lại.
ALTER TABLE [users] ADD [escrow_disclosure_accepted_at] datetime2(7);
