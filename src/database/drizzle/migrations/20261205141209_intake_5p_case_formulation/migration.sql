ALTER TABLE [client_intakes] DROP CONSTRAINT [CK_ci_phq9_score];--> statement-breakpoint
ALTER TABLE [client_intakes] DROP CONSTRAINT [CK_ci_phq9_sev];--> statement-breakpoint
ALTER TABLE [client_intakes] ADD [safety_answer] nvarchar(16);--> statement-breakpoint
ALTER TABLE [client_intakes] ADD [consent_recorded_at] datetime2(7);--> statement-breakpoint
ALTER TABLE [client_intakes] ADD [formulation] ntext;--> statement-breakpoint
ALTER TABLE [client_intakes] ALTER COLUMN [phq9_score] int;--> statement-breakpoint
ALTER TABLE [client_intakes] ALTER COLUMN [phq9_severity] nvarchar(32);--> statement-breakpoint
ALTER TABLE [client_intakes] ADD CONSTRAINT [CK_ci_safety_answer] CHECK (([safety_answer] IS NULL OR [safety_answer]='no' OR [safety_answer]='yes' OR [safety_answer]='unsure'));--> statement-breakpoint
ALTER TABLE [client_intakes] ADD CONSTRAINT [CK_ci_phq9_score] CHECK (([phq9_score] IS NULL OR ([phq9_score]>=(0) AND [phq9_score]<=(27))));--> statement-breakpoint
ALTER TABLE [client_intakes] ADD CONSTRAINT [CK_ci_phq9_sev] CHECK (([phq9_severity] IS NULL OR [phq9_severity]='severe' OR [phq9_severity]='moderately-severe' OR [phq9_severity]='moderate' OR [phq9_severity]='mild' OR [phq9_severity]='minimal'));