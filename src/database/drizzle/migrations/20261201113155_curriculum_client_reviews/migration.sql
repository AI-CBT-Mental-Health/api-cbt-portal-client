ALTER TABLE [enrollments] ADD [review_rating] int;--> statement-breakpoint
ALTER TABLE [enrollments] ADD [review_comment] nvarchar(2000);--> statement-breakpoint
ALTER TABLE [enrollments] ADD [reviewed_at] datetime2(7);