ALTER TABLE [users] ADD [nickname_changed_at] datetime2(7) NULL;
--> statement-breakpoint
ALTER TABLE [users] ADD [unique_code_changed_at] datetime2(7) NULL;
--> statement-breakpoint
UPDATE [users] SET [nickname_changed_at] = [identity_confirmed_at], [unique_code_changed_at] = [identity_confirmed_at] WHERE [identity_confirmed_at] IS NOT NULL;
