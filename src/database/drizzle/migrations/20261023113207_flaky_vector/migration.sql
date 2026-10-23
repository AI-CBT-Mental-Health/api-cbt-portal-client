CREATE SCHEMA [archive];
--> statement-breakpoint
CREATE TABLE [admin_profiles] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [admin_profiles_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [admin_profiles_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[department] nvarchar(255),
	[note] nvarchar(1000),
	CONSTRAINT [PK_89c52edc2b9c2178f1acd127f3a] PRIMARY KEY([id]),
	CONSTRAINT [UQ_a3d9676173d45095f26252902b1] UNIQUE([user_id])
);
--> statement-breakpoint
CREATE TABLE [client_profiles] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [client_profiles_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [client_profiles_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[age] int,
	[gender] nvarchar(20),
	[occupation] nvarchar(255),
	[status] nvarchar(20) NOT NULL CONSTRAINT [client_profiles_status_default] DEFAULT ('active'),
	[phq9_score] int,
	[severity] nvarchar(32),
	[last_session_at] datetime2(7),
	[total_sessions] int NOT NULL CONSTRAINT [client_profiles_total_sessions_default] DEFAULT ((0)),
	[anon_code] nvarchar(32) NOT NULL,
	[assigned_counselor_id] nvarchar(64),
	CONSTRAINT [PK_fc4acd4b04f4a0537e7213f8ddd] PRIMARY KEY([id]),
	CONSTRAINT [UQ_32d8d3224fec89ec191c4617f8e] UNIQUE([anon_code]),
	CONSTRAINT [UQ_542bfcd136b7ef76af7e4edf1d7] UNIQUE([user_id]),
	CONSTRAINT [CK_client_profiles_sev] CHECK (([severity] IS NULL OR ([severity]='severe' OR [severity]='moderately-severe' OR [severity]='moderate' OR [severity]='mild' OR [severity]='minimal')))
);
--> statement-breakpoint
CREATE TABLE [connection_requests] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [connection_requests_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [connection_requests_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64) NOT NULL,
	[status] nvarchar(20) NOT NULL CONSTRAINT [connection_requests_status_default] DEFAULT ('pending'),
	[terminate_reason] nvarchar(500),
	[terminated_by] nvarchar(16),
	[message] nvarchar(1000),
	[proposed_at] datetime2(7),
	[responded_at] datetime2(7),
	[decline_reason] nvarchar(500),
	[session_id] nvarchar(64),
	[race_group_id] nvarchar(64),
	[race_expires_at] datetime2(7),
	[race_position] int,
	[origin] nvarchar(16) NOT NULL CONSTRAINT [connection_requests_origin_default] DEFAULT ('client'),
	[reviewed_by] nvarchar(64),
	[reviewed_at] datetime2(7),
	[review_note] nvarchar(1000),
	CONSTRAINT [PK_a10611f5c871549e66b94f9f252] PRIMARY KEY([id]),
	CONSTRAINT [CK_cr_status] CHECK (([status]='pending' OR [status]='approved' OR [status]='awaiting_client' OR [status]='accepted' OR [status]='declined' OR [status]='cancelled' OR [status]='terminated')),
	CONSTRAINT [CK_cr_origin] CHECK (([origin]='client' OR [origin]='supervisor'))
);
--> statement-breakpoint
CREATE TABLE [counselor_approvals] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [counselor_approvals_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [counselor_approvals_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[counselor_id] nvarchar(64) NOT NULL,
	[status] nvarchar(32) NOT NULL CONSTRAINT [counselor_approvals_status_default] DEFAULT ('pending'),
	[reviewed_by] nvarchar(64),
	[reviewed_at] datetime2(7),
	[reason] nvarchar(1000),
	CONSTRAINT [PK_ff90d9906117cfe30139fe4d892] PRIMARY KEY([id]),
	CONSTRAINT [CK_ca_status] CHECK (([status]='rejected' OR [status]='approved' OR [status]='pending'))
);
--> statement-breakpoint
CREATE TABLE [counselor_keys] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [counselor_keys_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [counselor_keys_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[counselor_id] nvarchar(64) NOT NULL,
	[public_key] varbinary(32) NOT NULL,
	[signing_public_key] varbinary(32) NOT NULL,
	[key_creation] datetime2(7) NOT NULL,
	[recovery_hash] varbinary(32) NOT NULL,
	[rotated_at] datetime2(7),
	[rotation_reason] nvarchar(64),
	CONSTRAINT [PK_0ada16de31881513a54094c18c4] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [counselor_profiles] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [counselor_profiles_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [counselor_profiles_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[title] nvarchar(255),
	[specialty] ntext,
	[rating] decimal(2,1) NOT NULL CONSTRAINT [counselor_profiles_rating_default] DEFAULT ((0)),
	[total_sessions] int NOT NULL CONSTRAINT [counselor_profiles_total_sessions_default] DEFAULT ((0)),
	[price_per_session] int NOT NULL CONSTRAINT [counselor_profiles_price_per_session_default] DEFAULT ((0)),
	[experience_years] int NOT NULL CONSTRAINT [counselor_profiles_experience_years_default] DEFAULT ((0)),
	[bio] nvarchar(4000),
	[approach] nvarchar(255),
	[languages] ntext,
	[certifications] ntext,
	[next_available_at] datetime2(7),
	[education] ntext,
	[population_suitability] ntext,
	[crisis_competent] bit NOT NULL CONSTRAINT [counselor_profiles_crisis_competent_default] DEFAULT ((0)),
	[max_severity] nvarchar(32),
	[treatment_modalities] ntext,
	[session_formats] ntext,
	[location] nvarchar(255),
	[response_time] nvarchar(100),
	[course_count] int NOT NULL CONSTRAINT [counselor_profiles_course_count_default] DEFAULT ((0)),
	CONSTRAINT [PK_8bb35f9923ab6d90f982b399cd5] PRIMARY KEY([id]),
	CONSTRAINT [UQ_b9b371ffdc488d632a0f46f9f34] UNIQUE([user_id])
);
--> statement-breakpoint
CREATE TABLE [refresh_tokens] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [refresh_tokens_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [refresh_tokens_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[token_hash] nvarchar(128) NOT NULL,
	[expires_at] datetime2(7) NOT NULL,
	[revoked_at] datetime2(7),
	[user_agent] nvarchar(500),
	[ip_address] nvarchar(64),
	CONSTRAINT [PK_7d8bee0204106019488c4c50ffa] PRIMARY KEY([id]),
	CONSTRAINT [UQ_a7838d2ba25be1342091b6695f1] UNIQUE([token_hash])
);
--> statement-breakpoint
CREATE TABLE [supervisor_counselor] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [supervisor_counselor_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [supervisor_counselor_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[supervisor_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64) NOT NULL,
	CONSTRAINT [PK_8fae667779419c1452b2a0cc1f1] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [supervisor_profiles] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [supervisor_profiles_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [supervisor_profiles_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[title] nvarchar(255),
	[bio] nvarchar(2000),
	[specialties] ntext,
	CONSTRAINT [PK_906182b01d855c8d73084009fb1] PRIMARY KEY([id]),
	CONSTRAINT [UQ_9645ff58ee9bdaf05817f850229] UNIQUE([user_id])
);
--> statement-breakpoint
CREATE TABLE [users] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [users_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [users_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[email] nvarchar(255) NOT NULL,
	[password_hash] nvarchar(255) NOT NULL,
	[full_name] nvarchar(255) NOT NULL,
	[phone] nvarchar(20),
	[avatar] nvarchar(500),
	[image_public_id] nvarchar(200),
	[role] nvarchar(20) NOT NULL,
	[status] nvarchar(20) NOT NULL CONSTRAINT [users_status_default] DEFAULT ('active'),
	[failed_login_attempts] int NOT NULL CONSTRAINT [users_failed_login_attempts_default] DEFAULT ((0)),
	[locked_until] datetime2(7),
	[last_login_at] datetime2(7),
	[joined_at] datetime2(7),
	CONSTRAINT [PK_a3ffb1c0c8416b9fc6f907b7433] PRIMARY KEY([id]),
	CONSTRAINT [UQ_97672ac88f789774dd47f7c8be3] UNIQUE([email]),
	CONSTRAINT [CK_users_role] CHECK (([role]='admin' OR [role]='supervisor' OR [role]='therapist' OR [role]='client')),
	CONSTRAINT [CK_users_status] CHECK (([status]='locked' OR [status]='inactive' OR [status]='active'))
);
--> statement-breakpoint
CREATE TABLE [client_intakes] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [client_intakes_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [client_intakes_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[phq9_score] int NOT NULL,
	[phq9_severity] nvarchar(32) NOT NULL,
	[phq9_crisis] bit NOT NULL CONSTRAINT [client_intakes_phq9_crisis_default] DEFAULT ((0)),
	[gad7_score] int,
	[intake_text] nvarchar(4000),
	[broad_goal] nvarchar(1000),
	[operational_goals] ntext,
	[lifestyle] ntext,
	[suitability] ntext,
	[age_group] nvarchar(32),
	[completed_at] datetime2(7),
	CONSTRAINT [PK_client_intakes] PRIMARY KEY([id]),
	CONSTRAINT [CK_ci_phq9_score] CHECK (([phq9_score]>=(0) AND [phq9_score]<=(27))),
	CONSTRAINT [CK_ci_phq9_sev] CHECK (([phq9_severity]='severe' OR [phq9_severity]='moderately-severe' OR [phq9_severity]='moderate' OR [phq9_severity]='mild' OR [phq9_severity]='minimal')),
	CONSTRAINT [CK_ci_gad7_score] CHECK (([gad7_score] IS NULL OR ([gad7_score]>=(0) AND [gad7_score]<=(21))))
);
--> statement-breakpoint
CREATE TABLE [gad7_assessments] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [gad7_assessments_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [gad7_assessments_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[score] int NOT NULL,
	[severity] nvarchar(32) NOT NULL,
	[session_id] nvarchar(64),
	[assessed_at] datetime2(7) NOT NULL,
	[assessed_by] nvarchar(64),
	CONSTRAINT [PK_2d43bedfc2a7ce8816976be0cb9] PRIMARY KEY([id]),
	CONSTRAINT [CK_gad7_score] CHECK (([score]>=(0) AND [score]<=(21)))
);
--> statement-breakpoint
CREATE TABLE [gad7_responses] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [gad7_responses_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [gad7_responses_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[assessment_id] nvarchar(64) NOT NULL,
	[question_number] int NOT NULL,
	[value] int NOT NULL,
	CONSTRAINT [PK_71882a3da823a6878eb9e57b881] PRIMARY KEY([id]),
	CONSTRAINT [CK_gr_qnum] CHECK (([question_number]>=(1) AND [question_number]<=(7))),
	CONSTRAINT [CK_gr_value] CHECK (([value]>=(0) AND [value]<=(3)))
);
--> statement-breakpoint
CREATE TABLE [phq9_assessments] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [phq9_assessments_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [phq9_assessments_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[score] int NOT NULL,
	[severity] nvarchar(32) NOT NULL,
	[crisis] bit NOT NULL CONSTRAINT [phq9_assessments_crisis_default] DEFAULT ((0)),
	[session_id] nvarchar(64),
	[assessed_at] datetime2(7) NOT NULL,
	[assessed_by] nvarchar(64),
	CONSTRAINT [PK_83bcc40884cd13a42ef1bcbf3c0] PRIMARY KEY([id]),
	CONSTRAINT [CK_phq9_score] CHECK (([score]>=(0) AND [score]<=(27))),
	CONSTRAINT [CK_phq9_sev] CHECK (([severity]='severe' OR [severity]='moderately-severe' OR [severity]='moderate' OR [severity]='mild' OR [severity]='minimal'))
);
--> statement-breakpoint
CREATE TABLE [phq9_responses] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [phq9_responses_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [phq9_responses_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[assessment_id] nvarchar(64) NOT NULL,
	[question_number] int NOT NULL,
	[value] int NOT NULL,
	CONSTRAINT [PK_eda42a7580f1c4d41203ff46097] PRIMARY KEY([id]),
	CONSTRAINT [CK_pr_qnum] CHECK (([question_number]>=(1) AND [question_number]<=(9))),
	CONSTRAINT [CK_pr_value] CHECK (([value]>=(0) AND [value]<=(3)))
);
--> statement-breakpoint
CREATE TABLE [safety_plans] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [safety_plans_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [safety_plans_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[warning_signs] ntext,
	[internal_coping] ntext,
	[social_distractions] ntext,
	[support_contacts] ntext,
	[professional_contacts] ntext,
	[lethal_means] ntext,
	[reasons_to_live] ntext,
	[location] nvarchar(255),
	[emergency_contact] nvarchar(50),
	[completion_percent] int NOT NULL CONSTRAINT [safety_plans_completion_percent_default] DEFAULT ((0)),
	[is_active] bit NOT NULL CONSTRAINT [safety_plans_is_active_default] DEFAULT ((1)),
	[created_by] nvarchar(64),
	CONSTRAINT [PK_20b0f16be4a56d72a0573175c61] PRIMARY KEY([id]),
	CONSTRAINT [CK_sp_pct] CHECK (([completion_percent]>=(0) AND [completion_percent]<=(100)))
);
--> statement-breakpoint
CREATE TABLE [suicide_risk_assessments] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [suicide_risk_assessments_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [suicide_risk_assessments_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[ideation] bit NOT NULL CONSTRAINT [suicide_risk_assessments_ideation_default] DEFAULT ((0)),
	[reasons_for_living] bit NOT NULL CONSTRAINT [suicide_risk_assessments_reasons_for_living_default] DEFAULT ((0)),
	[intent] bit NOT NULL CONSTRAINT [suicide_risk_assessments_intent_default] DEFAULT ((0)),
	[plan] bit NOT NULL CONSTRAINT [suicide_risk_assessments_plan_default] DEFAULT ((0)),
	[hopelessness] bit NOT NULL CONSTRAINT [suicide_risk_assessments_hopelessness_default] DEFAULT ((0)),
	[reasons_for_hopelessness] ntext,
	[risk_level] nvarchar(16) NOT NULL,
	[assessed_by] nvarchar(64) NOT NULL,
	[assessed_at] datetime2(7) NOT NULL,
	[session_id] nvarchar(64),
	[notes] nvarchar(2000),
	CONSTRAINT [PK_eff9ae86a7a6b7f00c63a9d1502] PRIMARY KEY([id]),
	CONSTRAINT [CK_sra_risk] CHECK (([risk_level]='high' OR [risk_level]='moderate' OR [risk_level]='low'))
);
--> statement-breakpoint
CREATE TABLE [quiz_assignments] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [quiz_assignments_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [quiz_assignments_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[therapist_id] nvarchar(64),
	[client_id] nvarchar(64) NOT NULL,
	[client_name] nvarchar(255),
	[course_id] nvarchar(64),
	[session_id] int,
	[quiz_id] nvarchar(64) NOT NULL,
	[due_date] datetime2(7),
	[status] nvarchar(20) NOT NULL CONSTRAINT [quiz_assignments_status_default] DEFAULT ('assigned'),
	[score] int,
	[max_score] int,
	[completed_at] datetime2(7),
	CONSTRAINT [PK_568d92e1e614b1fb9f4a90972db] PRIMARY KEY([id]),
	CONSTRAINT [CK_qa_status] CHECK (([status]='completed' OR [status]='in_progress' OR [status]='assigned'))
);
--> statement-breakpoint
CREATE TABLE [quiz_attempts] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [quiz_attempts_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [quiz_attempts_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[assignment_id] nvarchar(64) NOT NULL,
	[started_at] datetime2(7),
	[submitted_at] datetime2(7),
	[score] int,
	[max_score] int,
	[passed] bit NOT NULL CONSTRAINT [quiz_attempts_passed_default] DEFAULT ((0)),
	[responses] ntext,
	CONSTRAINT [PK_a84a93fb092359516dc5b325b90] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [quiz_questions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [quiz_questions_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [quiz_questions_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[quiz_id] nvarchar(64),
	[type] nvarchar(16) NOT NULL,
	[prompt] nvarchar(2000) NOT NULL,
	[points] int NOT NULL CONSTRAINT [quiz_questions_points_default] DEFAULT ((1)),
	[explanation] nvarchar(4000),
	[topic] nvarchar(100),
	[scope] nvarchar(64) NOT NULL CONSTRAINT [quiz_questions_scope_default] DEFAULT ('global'),
	[payload] ntext,
	[created_by] nvarchar(64),
	CONSTRAINT [PK_ec0447fd30d9f5c182e7653bfd3] PRIMARY KEY([id]),
	CONSTRAINT [CK_qqp_type] CHECK (([type]='wheel' OR [type]='memory' OR [type]='video' OR [type]='audio' OR [type]='likert' OR [type]='hotspot' OR [type]='flashcard' OR [type]='wordbank' OR [type]='ordering' OR [type]='fillblank' OR [type]='matching' OR [type]='truefalse' OR [type]='multi' OR [type]='mcq'))
);
--> statement-breakpoint
CREATE TABLE [quizzes] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [quizzes_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [quizzes_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[title] nvarchar(500) NOT NULL,
	[description] nvarchar(2000),
	[passing_score] int NOT NULL CONSTRAINT [quizzes_passing_score_default] DEFAULT ((70)),
	[show_feedback] nvarchar(20) NOT NULL CONSTRAINT [quizzes_show_feedback_default] DEFAULT ('after-submit'),
	CONSTRAINT [PK_b24f0f7662cf6b3a0e7dba0a1b4] PRIMARY KEY([id]),
	CONSTRAINT [CK_qz_pass] CHECK (([passing_score]>=(0) AND [passing_score]<=(100)))
);
--> statement-breakpoint
CREATE TABLE [handout_definitions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [handout_definitions_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [handout_definitions_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[title] nvarchar(500) NOT NULL,
	[category] nvarchar(100) NOT NULL CONSTRAINT [handout_definitions_category_default] DEFAULT ('general'),
	[duration] nvarchar(100),
	[source] nvarchar(500),
	[description] nvarchar(2000),
	[fields] ntext,
	[scope] nvarchar(16) NOT NULL CONSTRAINT [handout_definitions_scope_default] DEFAULT ('global'),
	[created_by_id] nvarchar(64),
	[version] int NOT NULL CONSTRAINT [handout_definitions_version_default] DEFAULT ((1)),
	CONSTRAINT [PK_0b621796ae3217990a91c4a69d2] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [handout_submissions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [handout_submissions_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [handout_submissions_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[handout_id] nvarchar(64) NOT NULL,
	[session_id] nvarchar(64),
	[values] ntext,
	[status] nvarchar(20) NOT NULL CONSTRAINT [handout_submissions_status_default] DEFAULT ('draft'),
	[reviewed_by] nvarchar(64),
	[feedback] nvarchar(2000),
	CONSTRAINT [PK_7999a262ec0af9a953cdf0aa6d3] PRIMARY KEY([id]),
	CONSTRAINT [CK_hs_status] CHECK (([status]='reviewed' OR [status]='submitted' OR [status]='draft'))
);
--> statement-breakpoint
CREATE TABLE [curriculum_sessions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [curriculum_sessions_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [curriculum_sessions_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[curriculum_id] nvarchar(64) NOT NULL,
	[number] int NOT NULL,
	[title] nvarchar(500) NOT NULL,
	[duration_min] int,
	[objectives] ntext,
	[agenda] ntext,
	CONSTRAINT [PK_ecfb3f98e15ec836846ea9a32aa] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [curriculum_templates] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [curriculum_templates_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [curriculum_templates_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[name] nvarchar(255) NOT NULL,
	[short_title] nvarchar(255),
	[description] nvarchar(4000),
	[session_count] int NOT NULL CONSTRAINT [curriculum_templates_session_count_default] DEFAULT ((1)),
	[session_duration_min] int NOT NULL CONSTRAINT [curriculum_templates_session_duration_min_default] DEFAULT ((50)),
	[min_severity] nvarchar(32) NOT NULL CONSTRAINT [curriculum_templates_min_severity_default] DEFAULT ('mild'),
	[max_severity] nvarchar(32) NOT NULL CONSTRAINT [curriculum_templates_max_severity_default] DEFAULT ('severe'),
	[target_specialty] ntext,
	[population_suitability] ntext,
	[techniques] ntext,
	[source] nvarchar(500),
	[sessions] ntext,
	CONSTRAINT [PK_53e308efb928aa0a7768f34c232] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [enrollments] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [enrollments_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [enrollments_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[curriculum_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64),
	[status] nvarchar(20) NOT NULL CONSTRAINT [enrollments_status_default] DEFAULT ('active'),
	[progress] int NOT NULL CONSTRAINT [enrollments_progress_default] DEFAULT ((0)),
	[started_at] datetime2(7),
	CONSTRAINT [PK_7c0f752f9fb68bf6ed7367ab00f] PRIMARY KEY([id]),
	CONSTRAINT [CK_en_progress] CHECK (([progress]>=(0) AND [progress]<=(100))),
	CONSTRAINT [CK_en_status] CHECK (([status]='dropped' OR [status]='paused' OR [status]='completed' OR [status]='active'))
);
--> statement-breakpoint
CREATE TABLE [maintenance_plans] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [maintenance_plans_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [maintenance_plans_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[relapse_prevention] ntext,
	[follow_up_intervals] ntext,
	[self_management] ntext,
	[end_date] date,
	[total_active_sessions] int NOT NULL CONSTRAINT [maintenance_plans_total_active_sessions_default] DEFAULT ((0)),
	[created_by] nvarchar(64),
	CONSTRAINT [PK_bc2a330993cedb65505a154ac5d] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [recurring_rules] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [recurring_rules_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [recurring_rules_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[frequency] nvarchar(20) NOT NULL CONSTRAINT [recurring_rules_frequency_default] DEFAULT ('weekly'),
	[interval] int NOT NULL CONSTRAINT [recurring_rules_interval_default] DEFAULT ((1)),
	[by_day] ntext,
	[time_of_day] nvarchar(5),
	[start_date] date,
	[end_date] date,
	[count] int,
	[exceptions] ntext,
	CONSTRAINT [PK_22942a1b99033aea3a8bc8f9e8d] PRIMARY KEY([id]),
	CONSTRAINT [CK_rr_freq] CHECK (([frequency]='monthly' OR [frequency]='weekly' OR [frequency]='daily'))
);
--> statement-breakpoint
CREATE TABLE [therapy_sessions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [therapy_sessions_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [therapy_sessions_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64),
	[client_name] nvarchar(255),
	[counselor_id] nvarchar(64),
	[course_id] nvarchar(64),
	[session_number] int,
	[title] nvarchar(500),
	[scheduled_at] datetime2(7),
	[duration_min] int NOT NULL CONSTRAINT [therapy_sessions_duration_min_default] DEFAULT ((50)),
	[status] nvarchar(20) NOT NULL CONSTRAINT [therapy_sessions_status_default] DEFAULT ('scheduled'),
	[type] nvarchar(20) NOT NULL CONSTRAINT [therapy_sessions_type_default] DEFAULT ('video'),
	[video_url] nvarchar(500),
	[notes] nvarchar(4000),
	[recurring_rule_id] nvarchar(64),
	CONSTRAINT [PK_6fe6d9add6f1790d13c7946d1cf] PRIMARY KEY([id]),
	CONSTRAINT [CK_ts_status] CHECK (([status]='no-show' OR [status]='cancelled' OR [status]='completed' OR [status]='in_progress' OR [status]='scheduled'))
);
--> statement-breakpoint
CREATE TABLE [treatment_curricula] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [treatment_curricula_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [treatment_curricula_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[title] nvarchar(500) NOT NULL,
	[short_title] nvarchar(255),
	[summary] nvarchar(4000),
	[target_specialty] ntext,
	[min_severity] nvarchar(32) NOT NULL CONSTRAINT [treatment_curricula_min_severity_default] DEFAULT ('mild'),
	[max_severity] nvarchar(32) NOT NULL CONSTRAINT [treatment_curricula_max_severity_default] DEFAULT ('severe'),
	[population_suitability] ntext,
	[session_count] int NOT NULL CONSTRAINT [treatment_curricula_session_count_default] DEFAULT ((1)),
	[session_duration_min] int NOT NULL CONSTRAINT [treatment_curricula_session_duration_min_default] DEFAULT ((50)),
	[format] nvarchar(32) NOT NULL CONSTRAINT [treatment_curricula_format_default] DEFAULT ('video'),
	[techniques] ntext,
	[source] nvarchar(500),
	[template_id] nvarchar(64),
	[author_counselor_id] nvarchar(64),
	[scope] nvarchar(16) NOT NULL CONSTRAINT [treatment_curricula_scope_default] DEFAULT ('global'),
	CONSTRAINT [PK_0ba862e6c1be1b82fce48451336] PRIMARY KEY([id]),
	CONSTRAINT [CK_tc_scope] CHECK (([scope]='global' OR [scope]='personal'))
);
--> statement-breakpoint
CREATE TABLE [abc_records] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [abc_records_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [abc_records_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[activating_event] nvarchar(2000),
	[thoughts] nvarchar(4000),
	[consequences_emotions] ntext,
	[consequences_behaviors] ntext,
	[consequences_physical] ntext,
	[d_alternative_emotions] ntext,
	[d_alternative_behaviors] ntext,
	[reasoning_direction] nvarchar(2000),
	[task_type] nvarchar(16) NOT NULL CONSTRAINT [abc_records_task_type_default] DEFAULT ('original'),
	[session_id] nvarchar(64),
	[created_by] nvarchar(64),
	CONSTRAINT [PK_ebe5add21e3dedfa9a5238aa258] PRIMARY KEY([id]),
	CONSTRAINT [CK_abc_task] CHECK (([task_type]='variation' OR [task_type]='original'))
);
--> statement-breakpoint
CREATE TABLE [behavioral_activations] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [behavioral_activations_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [behavioral_activations_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[activity] nvarchar(1000) NOT NULL,
	[mastery] int NOT NULL CONSTRAINT [behavioral_activations_mastery_default] DEFAULT ((0)),
	[pleasure] int NOT NULL CONSTRAINT [behavioral_activations_pleasure_default] DEFAULT ((0)),
	[scheduled_for] datetime2(7),
	[completed_at] datetime2(7),
	[is_completed] bit NOT NULL CONSTRAINT [behavioral_activations_is_completed_default] DEFAULT ((0)),
	[session_id] nvarchar(64),
	[note] nvarchar(1000),
	CONSTRAINT [PK_5528b328e7248726fbfa8ac6fa1] PRIMARY KEY([id]),
	CONSTRAINT [CK_ba_scale] CHECK (([mastery]>=(0) AND [mastery]<=(10) AND [pleasure]>=(0) AND [pleasure]<=(10)))
);
--> statement-breakpoint
CREATE TABLE [case_conceptualizations] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [case_conceptualizations_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [case_conceptualizations_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64) NOT NULL,
	[session_id] nvarchar(64),
	[early_experiences] nvarchar(4000),
	[environmental_stressors] ntext,
	[core_beliefs] ntext,
	[automatic_thoughts] ntext,
	[physical_symptoms] ntext,
	[behavior] ntext,
	[feelings_emotions] ntext,
	[situation] nvarchar(4000),
	[hypothesis] nvarchar(4000),
	[treatment_plan] ntext,
	[cultural_fit] nvarchar(4000),
	CONSTRAINT [PK_952ec50984d30c44150e00eaab2] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [exposure_hierarchies] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [exposure_hierarchies_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [exposure_hierarchies_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[site] nvarchar(500),
	[situational_type] nvarchar(16) NOT NULL CONSTRAINT [exposure_hierarchies_situational_type_default] DEFAULT ('in-vivo'),
	[suds_before] int NOT NULL CONSTRAINT [exposure_hierarchies_suds_before_default] DEFAULT ((50)),
	[suds_after] int,
	[suds_peak] int,
	[safety_behaviors] ntext,
	[exercise_date] datetime2(7),
	[note] nvarchar(2000),
	[is_completed] bit NOT NULL CONSTRAINT [exposure_hierarchies_is_completed_default] DEFAULT ((0)),
	CONSTRAINT [PK_df3034693187eeb6a70cf9951ac] PRIMARY KEY([id]),
	CONSTRAINT [CK_eh_suds] CHECK (([suds_before]>=(0) AND [suds_before]<=(100))),
	CONSTRAINT [CK_eh_type] CHECK (([situational_type]='interoceptive' OR [situational_type]='imaginal' OR [situational_type]='in-vivo'))
);
--> statement-breakpoint
CREATE TABLE [mood_logs] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [mood_logs_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [mood_logs_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[logged_on] date NOT NULL,
	[mood] int NOT NULL,
	[energy] int,
	[anxiety] int,
	[sleep] int,
	[note] nvarchar(2000),
	CONSTRAINT [PK_3b000e95f373708c5abf91f8a60] PRIMARY KEY([id]),
	CONSTRAINT [CK_ml_scale] CHECK (([mood]>=(0) AND [mood]<=(10)))
);
--> statement-breakpoint
CREATE TABLE [problem_lists] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [problem_lists_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [problem_lists_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[session_id] nvarchar(64),
	[item] nvarchar(1000) NOT NULL,
	[priority] int NOT NULL CONSTRAINT [problem_lists_priority_default] DEFAULT ((3)),
	[status] nvarchar(20) NOT NULL CONSTRAINT [problem_lists_status_default] DEFAULT ('open'),
	[goal_linked] nvarchar(1000),
	[created_by] nvarchar(64),
	CONSTRAINT [PK_bf4a4588bedf0fe97a997236f56] PRIMARY KEY([id]),
	CONSTRAINT [CK_pl_status] CHECK (([status]='resolved' OR [status]='addressed' OR [status]='open'))
);
--> statement-breakpoint
CREATE TABLE [problem_solving_records] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [problem_solving_records_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [problem_solving_records_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[solved_step] nvarchar(1) NOT NULL CONSTRAINT [problem_solving_records_solved_step_default] DEFAULT ('S'),
	[situation] nvarchar(2000),
	[options_considered] ntext,
	[chosen_solution] nvarchar(2000),
	[implementation_status] nvarchar(20) NOT NULL CONSTRAINT [problem_solving_records_implementation_status_default] DEFAULT ('pending'),
	[implementation_note] nvarchar(2000),
	[session_id] nvarchar(64),
	CONSTRAINT [PK_fc9d135167af7a59a37307a0ccf] PRIMARY KEY([id]),
	CONSTRAINT [CK_psr_status] CHECK (([implementation_status]='done' OR [implementation_status]='in_progress' OR [implementation_status]='pending')),
	CONSTRAINT [CK_psr_step] CHECK (([solved_step]='D' OR [solved_step]='E' OR [solved_step]='V' OR [solved_step]='L' OR [solved_step]='O' OR [solved_step]='S'))
);
--> statement-breakpoint
CREATE TABLE [relaxation_practice_logs] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [relaxation_practice_logs_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [relaxation_practice_logs_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[technique] nvarchar(32) NOT NULL,
	[duration_min] int NOT NULL CONSTRAINT [relaxation_practice_logs_duration_min_default] DEFAULT ((10)),
	[practiced_at] datetime2(7) NOT NULL,
	[self_rated_relief] int,
	[note] nvarchar(2000),
	CONSTRAINT [PK_1b5913c532bf31db24b8f8af9db] PRIMARY KEY([id]),
	CONSTRAINT [CK_rpl_tech] CHECK (([technique]='imagery' OR [technique]='deep-breathing' OR [technique]='pmr'))
);
--> statement-breakpoint
CREATE TABLE [thought_records] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [thought_records_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [thought_records_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[kind] nvarchar(16) NOT NULL CONSTRAINT [thought_records_kind_default] DEFAULT ('3col'),
	[event] nvarchar(2000),
	[automatic_thoughts] nvarchar(4000),
	[emotions] nvarchar(4000),
	[mood_before] int,
	[mood_after] int,
	[intermediate_beliefs] ntext,
	[core_belief] nvarchar(1000),
	[cognitive_distortions] ntext,
	[evidence_for] nvarchar(4000),
	[evidence_against] nvarchar(4000),
	[balanced_thoughts] nvarchar(4000),
	[session_id] nvarchar(64),
	[created_by] nvarchar(64),
	CONSTRAINT [PK_cbefc6ae7b38b84c91d7abcf000] PRIMARY KEY([id]),
	CONSTRAINT [CK_tr_kind] CHECK (([kind]='7col' OR [kind]='3col')),
	CONSTRAINT [CK_tr_mood] CHECK ((([mood_before] IS NULL OR [mood_before]>=(0) AND [mood_before]<=(100)) AND ([mood_after] IS NULL OR [mood_after]>=(0) AND [mood_after]<=(100))))
);
--> statement-breakpoint
CREATE TABLE [alerts] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [alerts_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [alerts_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64),
	[counselor_id] nvarchar(64),
	[severity] nvarchar(16) NOT NULL CONSTRAINT [alerts_severity_default] DEFAULT ('medium'),
	[type] nvarchar(32) NOT NULL CONSTRAINT [alerts_type_default] DEFAULT ('crisis'),
	[title] nvarchar(500) NOT NULL,
	[description] nvarchar(2000),
	[triggered_at] datetime2(7),
	[status] nvarchar(20) NOT NULL CONSTRAINT [alerts_status_default] DEFAULT ('pending'),
	[assigned_to] nvarchar(64),
	[resolution_notes] nvarchar(2000),
	[resolved_at] datetime2(7),
	CONSTRAINT [PK_60f895662df096bfcdfab7f4b96] PRIMARY KEY([id]),
	CONSTRAINT [CK_al_sev] CHECK (([severity]='high' OR [severity]='medium' OR [severity]='low')),
	CONSTRAINT [CK_al_status] CHECK (([status]='dismissed' OR [status]='resolved' OR [status]='acknowledged' OR [status]='pending'))
);
--> statement-breakpoint
CREATE TABLE [exercises] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [exercises_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [exercises_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64),
	[title] nvarchar(500) NOT NULL,
	[description] nvarchar(2000),
	[due_date] date,
	[session_id] nvarchar(64),
	[status] nvarchar(20) NOT NULL CONSTRAINT [exercises_status_default] DEFAULT ('assigned'),
	[submitted_at] datetime2(7),
	[answer] ntext,
	[grade_score] int,
	[grade_feedback] nvarchar(2000),
	[graded_by] nvarchar(64),
	CONSTRAINT [PK_c4c46f5fa89a58ba7c2d894e3c3] PRIMARY KEY([id]),
	CONSTRAINT [CK_ex_status] CHECK (([status]='graded' OR [status]='submitted' OR [status]='in_progress' OR [status]='assigned'))
);
--> statement-breakpoint
CREATE TABLE [chat_messages] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [chat_messages_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [chat_messages_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[thread_id] nvarchar(64) NOT NULL,
	[sender_id] nvarchar(64) NOT NULL,
	[sender_role] nvarchar(16) NOT NULL,
	[body] nvarchar(4000),
	[client_message_id] nvarchar(64),
	[read_at] datetime2(7),
	[ciphertext] varbinary(8000),
	[nonce] varbinary(24),
	[sender_pubkey_id] nvarchar(64),
	CONSTRAINT [PK_40c55ee0e571e268b0d3cd37d10] PRIMARY KEY([id]),
	CONSTRAINT [CK_cm_sender_role] CHECK (([sender_role]='client' OR [sender_role]='counselor' OR [sender_role]='supervisor'))
);
--> statement-breakpoint
CREATE TABLE [chat_system_events] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [chat_system_events_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [chat_system_events_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[thread_id] nvarchar(64) NOT NULL,
	[kind] nvarchar(32) NOT NULL,
	[title] nvarchar(255) NOT NULL,
	[link_target] nvarchar(500) NOT NULL,
	[created_by] nvarchar(64) NOT NULL,
	CONSTRAINT [PK_9ea770f5fef93c3520788c96e54] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [chat_threads] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [chat_threads_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [chat_threads_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64),
	[supervisor_id] nvarchar(64),
	[kind] nvarchar(16) NOT NULL CONSTRAINT [chat_threads_kind_default] DEFAULT ('care'),
	[client_alias] nvarchar(16) NOT NULL,
	[last_message_at] datetime2(7),
	[client_unread_count] int NOT NULL CONSTRAINT [chat_threads_client_unread_count_default] DEFAULT ((0)),
	[counselor_unread_count] int NOT NULL CONSTRAINT [chat_threads_counselor_unread_count_default] DEFAULT ((0)),
	[archived_at] datetime2(7),
	CONSTRAINT [PK_973a81c0adb9b18a5ea3ef95bf8] PRIMARY KEY([id]),
	CONSTRAINT [CK_chat_threads_kind] CHECK (([kind]='care' OR [kind]='supervision'))
);
--> statement-breakpoint
CREATE TABLE [articles] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [articles_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [articles_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[category] nvarchar(100) NOT NULL CONSTRAINT [articles_category_default] DEFAULT (N'Tổng quát'),
	[title] nvarchar(500) NOT NULL,
	[excerpt] nvarchar(2000),
	[author] nvarchar(255),
	[read_time] int NOT NULL CONSTRAINT [articles_read_time_default] DEFAULT ((5)),
	[ts] bigint,
	[published] bit NOT NULL CONSTRAINT [articles_published_default] DEFAULT ((1)),
	[image] nvarchar(500),
	[image_public_id] nvarchar(200),
	[body] ntext,
	[slug] nvarchar(300),
	CONSTRAINT [PK_0a6e2c450d83e0b6052c2793334] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [courses] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [courses_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [courses_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[title] nvarchar(500) NOT NULL,
	[subtitle] nvarchar(500),
	[image] nvarchar(500),
	[image_public_id] nvarchar(200),
	[price] int NOT NULL CONSTRAINT [courses_price_default] DEFAULT ((0)),
	[price_label] nvarchar(100),
	[original_price] nvarchar(100),
	[category] nvarchar(100),
	[level] nvarchar(100),
	[description] nvarchar(4000),
	[outcomes] ntext,
	[duration] nvarchar(100),
	[sessions] int,
	[certificate] bit NOT NULL CONSTRAINT [courses_certificate_default] DEFAULT ((0)),
	[featured] bit NOT NULL CONSTRAINT [courses_featured_default] DEFAULT ((0)),
	[counselor_id] nvarchar(64),
	CONSTRAINT [PK_3f70a487cc718ad8eda4e6d58c9] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [faq] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [faq_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [faq_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[question] nvarchar(500) NOT NULL,
	[answer] nvarchar(4000) NOT NULL,
	[position] int NOT NULL CONSTRAINT [faq_position_default] DEFAULT ((0)),
	CONSTRAINT [PK_d6f5a52b1a96dd8d0591f9fbc47] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [home_videos] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [home_videos_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [home_videos_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[title] nvarchar(255),
	[duration_label] nvarchar(100),
	[provider] nvarchar(16) NOT NULL,
	[src] nvarchar(500) NOT NULL,
	[poster] nvarchar(500) NOT NULL,
	[poster_public_id] nvarchar(200),
	[video_public_id] nvarchar(200),
	[published] bit NOT NULL CONSTRAINT [home_videos_published_default] DEFAULT ((1)),
	CONSTRAINT [PK_home_videos] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [how_it_works] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [how_it_works_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [how_it_works_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[position] int NOT NULL CONSTRAINT [how_it_works_position_default] DEFAULT ((0)),
	[title] nvarchar(500) NOT NULL,
	[description] nvarchar(4000),
	[icon] nvarchar(100),
	CONSTRAINT [PK_d9ea068920a21150d6c11198dea] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [partners] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [partners_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [partners_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[name] nvarchar(255) NOT NULL,
	[logo] nvarchar(500),
	[image_public_id] nvarchar(200),
	[url] nvarchar(500),
	[type] nvarchar(50) CONSTRAINT [partners_type_default] DEFAULT ('association'),
	CONSTRAINT [PK_998645b20820e4ab99aeae03b41] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [platform_stats] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [platform_stats_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [platform_stats_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[key] nvarchar(64) NOT NULL,
	[value] int NOT NULL CONSTRAINT [platform_stats_value_default] DEFAULT ((0)),
	[suffix] nvarchar(20),
	[label] nvarchar(255) NOT NULL,
	[source] nvarchar(255),
	[icon] nvarchar(100),
	CONSTRAINT [PK_b9b4e7668b280926973ebf31619] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [testimonials] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [testimonials_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [testimonials_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[name] nvarchar(255) NOT NULL,
	[role] nvarchar(255),
	[content] nvarchar(4000),
	[rating] int NOT NULL CONSTRAINT [testimonials_rating_default] DEFAULT ((5)),
	[avatar] nvarchar(500),
	[image_public_id] nvarchar(200),
	CONSTRAINT [PK_63b03c608bd258f115a0a4a1060] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [notification_logs] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [notification_logs_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [notification_logs_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[event_type] nvarchar(64) NOT NULL,
	[channel] nvarchar(16) NOT NULL,
	[status] nvarchar(16) NOT NULL CONSTRAINT [notification_logs_status_default] DEFAULT ('queued'),
	[provider_id] nvarchar(256),
	[error_message] nvarchar(1000),
	[sent_at] datetime2(7),
	[delivered_at] datetime2(7),
	CONSTRAINT [PK_19c524e644cdeaebfcffc284871] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [notification_preferences] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [notification_preferences_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [notification_preferences_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[email_enabled] bit NOT NULL CONSTRAINT [notification_preferences_email_enabled_default] DEFAULT ((1)),
	[sms_enabled] bit NOT NULL CONSTRAINT [notification_preferences_sms_enabled_default] DEFAULT ((1)),
	[web_push_enabled] bit NOT NULL CONSTRAINT [notification_preferences_web_push_enabled_default] DEFAULT ((1)),
	[in_app_enabled] bit NOT NULL CONSTRAINT [notification_preferences_in_app_enabled_default] DEFAULT ((1)),
	[phone_number] nvarchar(20),
	[phone_verified_at] datetime2(7),
	[quiet_hours_start] nvarchar(5),
	[quiet_hours_end] nvarchar(5),
	[web_push_subscription] nvarchar(4000),
	[locale] nvarchar(8) NOT NULL CONSTRAINT [notification_preferences_locale_default] DEFAULT ('vi'),
	CONSTRAINT [PK_e94e2b543f2f218ee68e4f4fad2] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [audit_logs] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [audit_logs_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [audit_logs_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[actor_id] nvarchar(64),
	[action] nvarchar(64) NOT NULL,
	[entity] nvarchar(64) NOT NULL,
	[entity_id] nvarchar(64) NOT NULL,
	[metadata] ntext,
	[ip_address] nvarchar(64),
	[user_agent] nvarchar(500),
	CONSTRAINT [PK_1bb179d048bbc581caa3b013439] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [crisis_resources] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [crisis_resources_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [crisis_resources_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[name] nvarchar(255) NOT NULL,
	[phone] nvarchar(100) NOT NULL,
	[availability] nvarchar(100),
	[languages] ntext,
	[region] nvarchar(100),
	[type] nvarchar(32) NOT NULL CONSTRAINT [crisis_resources_type_default] DEFAULT ('crisis'),
	[description] nvarchar(2000),
	CONSTRAINT [PK_c8bbd24dedb06642db2dc5abcfc] PRIMARY KEY([id]),
	CONSTRAINT [CK_cr_type] CHECK (([type]='text' OR [type]='facility' OR [type]='psychological' OR [type]='emergency' OR [type]='crisis'))
);
--> statement-breakpoint
CREATE TABLE [data_retention_policies] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [data_retention_policies_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [data_retention_policies_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[entity] nvarchar(64) NOT NULL,
	[retention_days] int NOT NULL,
	[action] nvarchar(16) NOT NULL,
	[is_medical] bit NOT NULL CONSTRAINT [data_retention_policies_is_medical_default] DEFAULT ((0)),
	[cutoff_column] nvarchar(64) NOT NULL CONSTRAINT [data_retention_policies_cutoff_column_default] DEFAULT ('created_at'),
	[last_run_at] datetime2(7),
	[last_row_count] int,
	CONSTRAINT [PK_f0272039a89c1c0aa616aedeaf5] PRIMARY KEY([id]),
	CONSTRAINT [UQ_bb7c5d65763fd1ce173448cd0d1] UNIQUE([entity])
);
--> statement-breakpoint
CREATE TABLE [deletion_requests] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [deletion_requests_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [deletion_requests_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[status] nvarchar(16) NOT NULL CONSTRAINT [deletion_requests_status_default] DEFAULT ('pending'),
	[reason] nvarchar(1000),
	[confirm_token] nvarchar(128) NOT NULL,
	[confirmed_at] datetime2(7),
	[scheduled_deletion_at] datetime2(7),
	[completed_at] datetime2(7),
	[cancelled_at] datetime2(7),
	CONSTRAINT [PK_f8ee986c713abeb93129e4bab0b] PRIMARY KEY([id]),
	CONSTRAINT [UQ_5708ce3b5a2ae13fa5b5d2ac6f0] UNIQUE([confirm_token])
);
--> statement-breakpoint
CREATE TABLE [rate_limit_settings] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [rate_limit_settings_created_at_default] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [rate_limit_settings_updated_at_default] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[setting_key] nvarchar(50) NOT NULL,
	[is_disabled] bit NOT NULL CONSTRAINT [rate_limit_settings_is_disabled_default] DEFAULT ((0)),
	[disabled_reason] nvarchar(500),
	[disabled_by] nvarchar(64),
	[expires_at] datetime2(0),
	CONSTRAINT [PK_6f93c172b9d5b51073727b1dd91] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [archive].[alerts] (
	[original_id] nvarchar(64),
	[original_created_at] datetime2(7),
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [alerts_archived_at_default] DEFAULT (sysutcdatetime()),
	[client_id] nvarchar(64),
	[counselor_id] nvarchar(64),
	[severity] nvarchar(16),
	[type] nvarchar(32),
	[title] nvarchar(500),
	[description] nvarchar(2000),
	[triggered_at] datetime2(7),
	[status] nvarchar(20),
	[assigned_to] nvarchar(64),
	[resolution_notes] nvarchar(2000),
	[resolved_at] datetime2(7),
	CONSTRAINT [PK_arc_alerts] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[audit_logs] (
	[original_id] nvarchar(64),
	[original_created_at] datetime2(7),
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [audit_logs_archived_at_default] DEFAULT (sysutcdatetime()),
	[actor_id] nvarchar(64),
	[action] nvarchar(64),
	[entity] nvarchar(64),
	[entity_id] nvarchar(64),
	[metadata] nvarchar(max),
	[ip_address] nvarchar(64),
	[user_agent] nvarchar(500),
	CONSTRAINT [PK_arc_audit_logs] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[chat_messages] (
	[original_id] nvarchar(64),
	[original_created_at] datetime2(7),
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [chat_messages_archived_at_default] DEFAULT (sysutcdatetime()),
	[thread_id] nvarchar(64),
	[sender_id] nvarchar(64),
	[sender_role] nvarchar(16),
	[body] nvarchar(4000),
	[client_message_id] nvarchar(64),
	[read_at] datetime2(7),
	[ciphertext] varbinary(8000),
	[nonce] varbinary(24),
	[sender_pubkey_id] nvarchar(64),
	CONSTRAINT [PK_arc_chat_messages] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[chat_threads] (
	[original_id] nvarchar(64),
	[original_created_at] datetime2(7),
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [chat_threads_archived_at_default] DEFAULT (sysutcdatetime()),
	[client_id] nvarchar(64),
	[counselor_id] nvarchar(64),
	[client_alias] nvarchar(16),
	[last_message_at] datetime2(7),
	[client_unread_count] int,
	[counselor_unread_count] int,
	[original_archived_at] datetime2(7),
	CONSTRAINT [PK_arc_chat_threads] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[connection_requests] (
	[original_id] nvarchar(64),
	[original_created_at] datetime2(7),
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [connection_requests_archived_at_default] DEFAULT (sysutcdatetime()),
	[client_id] nvarchar(64),
	[counselor_id] nvarchar(64),
	[status] nvarchar(20),
	[message] nvarchar(1000),
	[proposed_at] datetime2(7),
	[responded_at] datetime2(7),
	[decline_reason] nvarchar(500),
	[session_id] nvarchar(64),
	[race_group_id] nvarchar(64),
	[race_expires_at] datetime2(7),
	[race_position] int,
	CONSTRAINT [PK_arc_connection_requests] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[notification_logs] (
	[original_id] nvarchar(64),
	[original_created_at] datetime2(7),
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [notification_logs_archived_at_default] DEFAULT (sysutcdatetime()),
	[user_id] nvarchar(64),
	[event_type] nvarchar(64),
	[channel] nvarchar(16),
	[status] nvarchar(16),
	[provider_id] nvarchar(256),
	[error_message] nvarchar(1000),
	[sent_at] datetime2(7),
	[delivered_at] datetime2(7),
	CONSTRAINT [PK_arc_notification_logs] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[refresh_tokens] (
	[original_id] nvarchar(64),
	[original_created_at] datetime2(7),
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [refresh_tokens_archived_at_default] DEFAULT (sysutcdatetime()),
	[user_id] nvarchar(64),
	[token_hash] nvarchar(128),
	[expires_at] datetime2(7),
	[revoked_at] datetime2(7),
	[user_agent] nvarchar(500),
	[ip_address] nvarchar(64),
	CONSTRAINT [PK_arc_refresh_tokens] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
CREATE TABLE [archive].[therapy_sessions] (
	[original_id] nvarchar(64),
	[original_created_at] datetime2(7),
	[archived_at] datetime2(7) NOT NULL CONSTRAINT [therapy_sessions_archived_at_default] DEFAULT (sysutcdatetime()),
	[client_id] nvarchar(64),
	[client_name] nvarchar(255),
	[counselor_id] nvarchar(64),
	[course_id] nvarchar(64),
	[session_number] int,
	[title] nvarchar(500),
	[scheduled_at] datetime2(7),
	[duration_min] int,
	[status] nvarchar(20),
	[type] nvarchar(20),
	[video_url] nvarchar(500),
	[notes] nvarchar(4000),
	[recurring_rule_id] nvarchar(64),
	CONSTRAINT [PK_arc_therapy_sessions] PRIMARY KEY([original_id],[original_created_at])
);
--> statement-breakpoint
ALTER TABLE [admin_profiles] ADD CONSTRAINT [FK_a3d9676173d45095f26252902b1] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [client_profiles] ADD CONSTRAINT [FK_28e6f67959817af010ce27e73fa] FOREIGN KEY ([assigned_counselor_id]) REFERENCES [users]([id]) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE [client_profiles] ADD CONSTRAINT [FK_542bfcd136b7ef76af7e4edf1d7] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [connection_requests] ADD CONSTRAINT [FK_35c13799082f34ac48e54d3195e] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [connection_requests] ADD CONSTRAINT [FK_3eeaaf035a0536dbf1c04c293a3] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [connection_requests] ADD CONSTRAINT [FK_cr_reviewed_by] FOREIGN KEY ([reviewed_by]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [counselor_approvals] ADD CONSTRAINT [FK_4ae245d74a17d0cba7813505819] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [counselor_keys] ADD CONSTRAINT [FK_fe7f6ccdd60717b71349c8d3a27] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [counselor_profiles] ADD CONSTRAINT [FK_b9b371ffdc488d632a0f46f9f34] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [refresh_tokens] ADD CONSTRAINT [FK_3ddc983c5f7bcf132fd8732c3f4] FOREIGN KEY ([user_id]) REFERENCES [users]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [supervisor_counselor] ADD CONSTRAINT [FK_5a1869832f9508bde1677167039] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [supervisor_counselor] ADD CONSTRAINT [FK_9ed6615b2ed1723e58d1848ac58] FOREIGN KEY ([supervisor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [supervisor_profiles] ADD CONSTRAINT [FK_9645ff58ee9bdaf05817f850229] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [client_intakes] ADD CONSTRAINT [FK_client_intakes_client] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [gad7_assessments] ADD CONSTRAINT [FK_9b0c9a625391cfa5bc61dcdfcf8] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [gad7_responses] ADD CONSTRAINT [FK_e7a644dbc36e19abab745d12076] FOREIGN KEY ([assessment_id]) REFERENCES [gad7_assessments]([id]);--> statement-breakpoint
ALTER TABLE [phq9_assessments] ADD CONSTRAINT [FK_29532070fbbe7f8307ea1b4c1ec] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [phq9_responses] ADD CONSTRAINT [FK_71a6c2258b4574ef32567153af9] FOREIGN KEY ([assessment_id]) REFERENCES [phq9_assessments]([id]);--> statement-breakpoint
ALTER TABLE [safety_plans] ADD CONSTRAINT [FK_ccc173d900f5286f93a6c192a6c] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [suicide_risk_assessments] ADD CONSTRAINT [FK_92dd28bb411c676aaf267dd943d] FOREIGN KEY ([assessed_by]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [suicide_risk_assessments] ADD CONSTRAINT [FK_b7090ec0f9295a10014af65c96f] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [quiz_assignments] ADD CONSTRAINT [FK_5bf38b06a8df059f2d158a966c8] FOREIGN KEY ([quiz_id]) REFERENCES [quizzes]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [quiz_assignments] ADD CONSTRAINT [FK_669c357645d525d49a04d28e82e] FOREIGN KEY ([client_id]) REFERENCES [users]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [quiz_attempts] ADD CONSTRAINT [FK_bbe77e285567c54922939069106] FOREIGN KEY ([assignment_id]) REFERENCES [quiz_assignments]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [quiz_questions] ADD CONSTRAINT [FK_14c6d2b8f5be0bdb406a3895bb4] FOREIGN KEY ([quiz_id]) REFERENCES [quizzes]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [handout_submissions] ADD CONSTRAINT [FK_1f51814d1293f3f9ae9cee8cd01] FOREIGN KEY ([client_id]) REFERENCES [users]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [handout_submissions] ADD CONSTRAINT [FK_be76ef66306e53d6756ba0ab59a] FOREIGN KEY ([handout_id]) REFERENCES [handout_definitions]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [curriculum_sessions] ADD CONSTRAINT [FK_7d0a2d32dc8d83d485101082e61] FOREIGN KEY ([curriculum_id]) REFERENCES [treatment_curricula]([id]);--> statement-breakpoint
ALTER TABLE [enrollments] ADD CONSTRAINT [FK_67b2a2f1194cf05c66ef10a9cf1] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [maintenance_plans] ADD CONSTRAINT [FK_130f85ae9ff17b9e128a596847d] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [therapy_sessions] ADD CONSTRAINT [FK_57d40e1449fb7cbc1e5d824cee4] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE [therapy_sessions] ADD CONSTRAINT [FK_a2faed24d7631f722274f5ab71a] FOREIGN KEY ([recurring_rule_id]) REFERENCES [recurring_rules]([id]) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE [therapy_sessions] ADD CONSTRAINT [FK_becf2518ca45977a271bd404939] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD CONSTRAINT [FK_44c9e6b1508f99db43cf6dfd4a3] FOREIGN KEY ([author_counselor_id]) REFERENCES [users]([id]) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE [abc_records] ADD CONSTRAINT [FK_7e31d0ff7aa349a1b210553146a] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [behavioral_activations] ADD CONSTRAINT [FK_f5abe602436e658fff05f93ef9e] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [case_conceptualizations] ADD CONSTRAINT [FK_868d7c29916f9294f7296b7c74c] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [case_conceptualizations] ADD CONSTRAINT [FK_92734a98420aefe71e7ca0450a1] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [exposure_hierarchies] ADD CONSTRAINT [FK_ba68f26b36938d80b923bec4943] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [mood_logs] ADD CONSTRAINT [FK_268944254b7a13557227d3aaf1a] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [problem_lists] ADD CONSTRAINT [FK_cdfd674d0956844aa8dfa12efc7] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [problem_solving_records] ADD CONSTRAINT [FK_3f352039920f046f53a92aa300a] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [relaxation_practice_logs] ADD CONSTRAINT [FK_50d225e1558e9c9a692a111e79e] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [thought_records] ADD CONSTRAINT [FK_9856c140521f3455d99e9bf711b] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [alerts] ADD CONSTRAINT [FK_ab8ce47f6137bdfdd9d58f6c8e6] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [exercises] ADD CONSTRAINT [FK_cb5481099e23e7357260f930dcc] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [chat_messages] ADD CONSTRAINT [FK_0b7e57fe586503d477a8d5adaed] FOREIGN KEY ([thread_id]) REFERENCES [chat_threads]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [chat_messages] ADD CONSTRAINT [FK_9e5fc47ecb06d4d7b84633b1718] FOREIGN KEY ([sender_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [chat_system_events] ADD CONSTRAINT [FK_5637d9fd00ad4c33742f7f7cff5] FOREIGN KEY ([thread_id]) REFERENCES [chat_threads]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [chat_threads] ADD CONSTRAINT [FK_2f000a59162297c819fa8e520c4] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [chat_threads] ADD CONSTRAINT [FK_d4e2ed28335687dac6f6d551a16] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [chat_threads] ADD CONSTRAINT [FK_ct_supervisor] FOREIGN KEY ([supervisor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [notification_preferences] ADD CONSTRAINT [FK_64c90edc7310c6be7c10c96f675] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_a3d9676173d45095f26252902b] ON [admin_profiles] ([user_id]) WHERE ([user_id] IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_542bfcd136b7ef76af7e4edf1d] ON [client_profiles] ([user_id]) WHERE ([user_id] IS NOT NULL);--> statement-breakpoint
CREATE INDEX [IDX_ca20030a99d6e95fc1b96aac1b] ON [connection_requests] ([counselor_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_f420650c501cc750e5fe0f67a1] ON [connection_requests] ([client_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_85ec890d3899ba391d1f916433] ON [counselor_approvals] ([status]);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_fe7f6ccdd60717b71349c8d3a2] ON [counselor_keys] ([counselor_id]) WHERE ([counselor_id] IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX [UX_counselor_keys_counselor_id] ON [counselor_keys] ([counselor_id]);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_b9b371ffdc488d632a0f46f9f3] ON [counselor_profiles] ([user_id]) WHERE ([user_id] IS NOT NULL);--> statement-breakpoint
CREATE INDEX [IDX_3ddc983c5f7bcf132fd8732c3f] ON [refresh_tokens] ([user_id]);--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_a7838d2ba25be1342091b6695f] ON [refresh_tokens] ([token_hash]);--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_a1f9c32a54e51539d195448600] ON [supervisor_counselor] ([supervisor_id],[counselor_id]);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_9645ff58ee9bdaf05817f85022] ON [supervisor_profiles] ([user_id]) WHERE ([user_id] IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_97672ac88f789774dd47f7c8be] ON [users] ([email]);--> statement-breakpoint
CREATE UNIQUE INDEX [UX_client_intakes_client_id] ON [client_intakes] ([client_id]);--> statement-breakpoint
CREATE INDEX [IDX_client_intakes_client] ON [client_intakes] ([client_id]);--> statement-breakpoint
CREATE INDEX [IDX_adbd8ba7e359d823a79b1ebf6b] ON [gad7_assessments] ([client_id],[assessed_at]);--> statement-breakpoint
CREATE INDEX [IDX_cda504334a3c3585fdb28bbcb9] ON [phq9_assessments] ([client_id],[assessed_at]);--> statement-breakpoint
CREATE INDEX [IDX_9768b7b288240c60ebae42b73d] ON [safety_plans] ([client_id],[is_active]);--> statement-breakpoint
CREATE INDEX [IDX_2cfe67205d31598753674ffe2b] ON [suicide_risk_assessments] ([client_id],[assessed_at]);--> statement-breakpoint
CREATE INDEX [IDX_ed3f01b6b1bb86127e380cebe8] ON [suicide_risk_assessments] ([risk_level]);--> statement-breakpoint
CREATE INDEX [IDX_758cdb802f1dd7cc80669d3aee] ON [quiz_assignments] ([client_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_bbe77e285567c5492293906910] ON [quiz_attempts] ([assignment_id]);--> statement-breakpoint
CREATE INDEX [IDX_14c6d2b8f5be0bdb406a3895bb] ON [quiz_questions] ([quiz_id]);--> statement-breakpoint
CREATE INDEX [IDX_69341ce7e6ca607682440e722f] ON [quiz_questions] ([type]);--> statement-breakpoint
CREATE INDEX [IDX_6f5786b692caa601c219274653] ON [handout_definitions] ([scope],[created_by_id]);--> statement-breakpoint
CREATE INDEX [IDX_b4c14c56c3128f6c312f076be2] ON [handout_definitions] ([category]);--> statement-breakpoint
CREATE INDEX [IDX_28e69918565c0a1db989fa30f6] ON [handout_submissions] ([client_id],[handout_id]);--> statement-breakpoint
CREATE INDEX [IDX_59a266e59b36eac27277d2da01] ON [curriculum_sessions] ([curriculum_id],[number]);--> statement-breakpoint
CREATE INDEX [IDX_852d1e1af545a4ecad4c7961f5] ON [enrollments] ([client_id],[curriculum_id]);--> statement-breakpoint
CREATE INDEX [IDX_130f85ae9ff17b9e128a596847] ON [maintenance_plans] ([client_id]);--> statement-breakpoint
CREATE INDEX [IDX_5f1a9d1eee2684a8ef21db86da] ON [therapy_sessions] ([counselor_id],[scheduled_at]);--> statement-breakpoint
CREATE INDEX [IDX_cdca1e106137b52f8a3fd93bdd] ON [therapy_sessions] ([client_id],[scheduled_at]);--> statement-breakpoint
CREATE INDEX [IDX_tc_scope] ON [treatment_curricula] ([scope],[author_counselor_id]);--> statement-breakpoint
CREATE INDEX [IDX_587bf9390a14115380b7c066d0] ON [abc_records] ([client_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_2613d2ec55b763c12594e8144d] ON [behavioral_activations] ([client_id],[scheduled_for]);--> statement-breakpoint
CREATE INDEX [IDX_48a1a06918f7ce13d5fc8578b8] ON [case_conceptualizations] ([client_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_ba68f26b36938d80b923bec494] ON [exposure_hierarchies] ([client_id]);--> statement-breakpoint
CREATE INDEX [IDX_d9675c51d86e567d2a5cfa1c70] ON [mood_logs] ([client_id],[logged_on]);--> statement-breakpoint
CREATE INDEX [IDX_195748660a10579829d326221d] ON [problem_lists] ([client_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_3024e87f0ca2f38b0ec48eaaec] ON [problem_solving_records] ([client_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_f1e2bd2742f58995a267252f80] ON [relaxation_practice_logs] ([client_id],[practiced_at]);--> statement-breakpoint
CREATE INDEX [IDX_fd091bf3072f070e227a6188a2] ON [thought_records] ([client_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_790715658ee90620af89ccf5c4] ON [alerts] ([status],[severity]);--> statement-breakpoint
CREATE INDEX [IDX_ab8ce47f6137bdfdd9d58f6c8e] ON [alerts] ([client_id]);--> statement-breakpoint
CREATE INDEX [IDX_c4608b7182718a55bb2ca76fd2] ON [exercises] ([client_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_fd2116a2c1e922ce20984b8e7e] ON [chat_messages] ([thread_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_9951760a4cdfa5ae68c8fd41dc] ON [chat_system_events] ([thread_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_c8557fb54e2889181d79c5ad18] ON [chat_threads] ([client_id],[last_message_at]);--> statement-breakpoint
CREATE INDEX [IDX_d5e6b8898bf9502ec36cc8c46e] ON [chat_threads] ([counselor_id],[last_message_at]);--> statement-breakpoint
CREATE INDEX [IDX_ct_supervisor] ON [chat_threads] ([supervisor_id],[last_message_at]);--> statement-breakpoint
CREATE INDEX [IDX_ce46da62a5e412ebd1c0cf332e] ON [articles] ([category]);--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_26bf562aee76b3b1ea2c19eb09] ON [platform_stats] ([key]);--> statement-breakpoint
CREATE INDEX [IDX_6c7749cf9bbb4bb779f8ddc6fd] ON [notification_logs] ([user_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_7f67dd7e3279b40d94f4d29001] ON [notification_logs] ([event_type],[channel],[status]);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_64c90edc7310c6be7c10c96f67] ON [notification_preferences] ([user_id]) WHERE ([user_id] IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX [UX_notification_preferences_user_id] ON [notification_preferences] ([user_id]);--> statement-breakpoint
CREATE INDEX [IDX_4a85d553dbb4006bd350ab6f88] ON [audit_logs] ([actor_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_82edbc5f8a1821ff01b8b9c865] ON [audit_logs] ([entity],[entity_id]);--> statement-breakpoint
CREATE INDEX [IDX_c6fc1aa98cd056da43be654251] ON [crisis_resources] ([type]);--> statement-breakpoint
CREATE INDEX [IDX_0c59d47bf382a1e57348871987] ON [deletion_requests] ([user_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_5668f70acbc68290e61588523f] ON [deletion_requests] ([scheduled_deletion_at],[status]);--> statement-breakpoint
CREATE INDEX [IDX_5708ce3b5a2ae13fa5b5d2ac6f] ON [deletion_requests] ([confirm_token]);--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_fc7bc03836324c4b81a365b44e] ON [rate_limit_settings] ([setting_key]);--> statement-breakpoint
CREATE INDEX [IX_arc_ale_client] ON [archive].[alerts] ([client_id],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_ale_status] ON [archive].[alerts] ([status],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_al_entity] ON [archive].[audit_logs] ([entity],[entity_id]);--> statement-breakpoint
CREATE INDEX [IX_arc_al_actor] ON [archive].[audit_logs] ([actor_id],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_cm_thread] ON [archive].[chat_messages] ([thread_id],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_cm_sender] ON [archive].[chat_messages] ([sender_id]);--> statement-breakpoint
CREATE INDEX [IX_arc_ct_client] ON [archive].[chat_threads] ([client_id],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_ct_counselor] ON [archive].[chat_threads] ([counselor_id],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_cr_client] ON [archive].[connection_requests] ([client_id],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_cr_counselor] ON [archive].[connection_requests] ([counselor_id],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_nl_user] ON [archive].[notification_logs] ([user_id],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_rt_user] ON [archive].[refresh_tokens] ([user_id],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_ts_client] ON [archive].[therapy_sessions] ([client_id],[original_created_at]);--> statement-breakpoint
CREATE INDEX [IX_arc_ts_counselor] ON [archive].[therapy_sessions] ([counselor_id],[original_created_at]);