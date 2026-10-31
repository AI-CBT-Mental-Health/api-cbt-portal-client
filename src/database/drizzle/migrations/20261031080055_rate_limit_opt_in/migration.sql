-- Rate limiting becomes opt-in: every limiter is OFF unless an admin turns it on.
-- `is_disabled` (default 0 = limiter on) is replaced by `is_enabled` (default 0 = limiter off).
-- Old reason/actor/expiry described a *disable* action, so they are cleared after the rename.
EXEC sp_rename 'rate_limit_settings.disabled_reason', [reason], 'COLUMN';--> statement-breakpoint
EXEC sp_rename 'rate_limit_settings.disabled_by', [changed_by], 'COLUMN';--> statement-breakpoint
ALTER TABLE [rate_limit_settings] DROP CONSTRAINT [rate_limit_settings_is_disabled_default];--> statement-breakpoint
ALTER TABLE [rate_limit_settings] ADD [is_enabled] bit NOT NULL CONSTRAINT [rate_limit_settings_is_enabled_default] DEFAULT ((0));--> statement-breakpoint
ALTER TABLE [rate_limit_settings] DROP COLUMN [is_disabled];--> statement-breakpoint
UPDATE [rate_limit_settings] SET [reason] = NULL, [changed_by] = NULL, [expires_at] = NULL;
