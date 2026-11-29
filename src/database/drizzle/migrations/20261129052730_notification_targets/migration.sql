ALTER TABLE [client_intakes] DROP CONSTRAINT [CK_ci_gad7_score];--> statement-breakpoint
ALTER TABLE [chat_voice_files] DROP CONSTRAINT [DF__chat_voic__creat__0F582957];--> statement-breakpoint
DROP INDEX [UX_user_e2e_keys_user_active] ON [user_e2e_keys];--> statement-breakpoint
ALTER TABLE [notification_logs] ADD [context] nvarchar(4000);--> statement-breakpoint
ALTER TABLE [chat_voice_files] ADD CONSTRAINT [chat_voice_files_created_at_default] DEFAULT (getdate()) FOR [created_at];--> statement-breakpoint
CREATE UNIQUE INDEX [UX_user_e2e_keys_user_active] ON [user_e2e_keys] ([user_id]) WHERE [deleted_at] IS NULL;--> statement-breakpoint
ALTER TABLE [client_intakes] ADD CONSTRAINT [CK_ci_gad7_score] CHECK (([gad7_score] IS NULL OR ([gad7_score]>=(0) AND [gad7_score]<=(21))));