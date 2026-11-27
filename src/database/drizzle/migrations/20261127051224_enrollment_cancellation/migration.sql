ALTER TABLE [enrollments] ADD [cancellation_reason] nvarchar(2000);--> statement-breakpoint
ALTER TABLE [enrollments] ADD [cancelled_at] datetime2(7);--> statement-breakpoint
ALTER TABLE [enrollments] ADD [cancelled_by] nvarchar(64);