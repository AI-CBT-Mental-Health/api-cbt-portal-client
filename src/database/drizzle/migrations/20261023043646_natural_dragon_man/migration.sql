CREATE TABLE [abc_records] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_cb96dcf1206e922cc3583ab4a58] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_c813b0a8dbe2c3d5bcb0cac2a46] DEFAULT (getdate()),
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
	[task_type] nvarchar(16) NOT NULL CONSTRAINT [DF_a9eda6f2c7013768abbe3a4721d] DEFAULT ('original'),
	[session_id] nvarchar(64),
	[created_by] nvarchar(64),
	CONSTRAINT [PK_ebe5add21e3dedfa9a5238aa258] PRIMARY KEY([id]),
	CONSTRAINT [CK_abc_task] CHECK (([task_type]='variation' OR [task_type]='original'))
);
--> statement-breakpoint
CREATE TABLE [admin_profiles] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_be8e4fc17ef2473e5eeaf23cbe1] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_0b3e902ff8c36a23db4dc4f1f57] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[department] nvarchar(255),
	[note] nvarchar(1000),
	CONSTRAINT [PK_89c52edc2b9c2178f1acd127f3a] PRIMARY KEY([id]),
	CONSTRAINT [UQ_a3d9676173d45095f26252902b1] UNIQUE([user_id])
);
--> statement-breakpoint
CREATE TABLE [alerts] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_9a56f667c22a7afc04b8a45f83d] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_994652c88f9f10beb999cdef121] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64),
	[counselor_id] nvarchar(64),
	[severity] nvarchar(16) NOT NULL CONSTRAINT [DF_f206618be4e26b7c883e9899baf] DEFAULT ('medium'),
	[type] nvarchar(32) NOT NULL CONSTRAINT [DF_b5262085cf88e336618af2cc683] DEFAULT ('crisis'),
	[title] nvarchar(500) NOT NULL,
	[description] nvarchar(2000),
	[triggered_at] datetime2(7),
	[status] nvarchar(20) NOT NULL CONSTRAINT [DF_b63189bf8e5abf5b9188acca964] DEFAULT ('pending'),
	[assigned_to] nvarchar(64),
	[resolution_notes] nvarchar(2000),
	[resolved_at] datetime2(7),
	CONSTRAINT [PK_60f895662df096bfcdfab7f4b96] PRIMARY KEY([id]),
	CONSTRAINT [CK_al_sev] CHECK (([severity]='high' OR [severity]='medium' OR [severity]='low')),
	CONSTRAINT [CK_al_status] CHECK (([status]='dismissed' OR [status]='resolved' OR [status]='acknowledged' OR [status]='pending'))
);
--> statement-breakpoint
CREATE TABLE [articles] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_766eaf03c57b40f88a205e0c7e5] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_3c6afe716f2efa35d9a803dd400] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[category] nvarchar(100) NOT NULL CONSTRAINT [DF_ce46da62a5e412ebd1c0cf332eb] DEFAULT (N'Tổng quát'),
	[title] nvarchar(500) NOT NULL,
	[excerpt] nvarchar(2000),
	[author] nvarchar(255),
	[read_time] int NOT NULL CONSTRAINT [DF_9cc9c24403e99755332b3af844f] DEFAULT ((5)),
	[ts] bigint,
	[published] bit NOT NULL CONSTRAINT [DF_cf088094bae45c4157e1cf8a52b] DEFAULT ((1)),
	[image] nvarchar(500),
	[image_public_id] nvarchar(200),
	[body] ntext,
	[slug] nvarchar(300),
	CONSTRAINT [PK_0a6e2c450d83e0b6052c2793334] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [audit_logs] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_2cd10fda8276bb995288acfbfb1] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_9f360f678b2d3a5e4b306a2f135] DEFAULT (getdate()),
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
CREATE TABLE [behavioral_activations] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_ea17d3569af772c44d29cf0db39] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_1023a8e652e2bbd7cbec70cc0b1] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[activity] nvarchar(1000) NOT NULL,
	[mastery] int NOT NULL CONSTRAINT [DF_b1d7328971b0c9585f80b2e7e62] DEFAULT ((0)),
	[pleasure] int NOT NULL CONSTRAINT [DF_a3039a3e6ef6019ce5fdfc54778] DEFAULT ((0)),
	[scheduled_for] datetime2(7),
	[completed_at] datetime2(7),
	[is_completed] bit NOT NULL CONSTRAINT [DF_67ef232d96366cc66b7d42485a9] DEFAULT ((0)),
	[session_id] nvarchar(64),
	[note] nvarchar(1000),
	CONSTRAINT [PK_5528b328e7248726fbfa8ac6fa1] PRIMARY KEY([id]),
	CONSTRAINT [CK_ba_scale] CHECK (([mastery]>=(0) AND [mastery]<=(10) AND [pleasure]>=(0) AND [pleasure]<=(10)))
);
--> statement-breakpoint
CREATE TABLE [case_conceptualizations] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_8584063460212c3e27119a6b2f7] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_936ed4be5c4ea669e4d6ce83b52] DEFAULT (getdate()),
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
CREATE TABLE [chat_messages] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_52d89390506ed998a56a73c04cd] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_c0503b92bed2f0a6b286b680424] DEFAULT (getdate()),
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
	CONSTRAINT [PK_40c55ee0e571e268b0d3cd37d10] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [chat_system_events] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_41619f0d22947530e29e1d0eb84] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_5fe81d13710981b548021cbd216] DEFAULT (getdate()),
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
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_cf96b0a3a2a88b8e3a2c9e27b87] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_856fa1d443fecf0ea1f9ed82a59] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64) NOT NULL,
	[client_alias] nvarchar(16) NOT NULL,
	[last_message_at] datetime2(7),
	[client_unread_count] int NOT NULL CONSTRAINT [DF_7c9f42e8a6bedc59b648d00ec43] DEFAULT ((0)),
	[counselor_unread_count] int NOT NULL CONSTRAINT [DF_00355f36baa996bfdc325a46504] DEFAULT ((0)),
	[archived_at] datetime2(7),
	CONSTRAINT [PK_973a81c0adb9b18a5ea3ef95bf8] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [client_profiles] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_0943bd81088fd4a8d11d69ccf09] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_63e9023ed41c9886c7554a8345f] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[age] int,
	[gender] nvarchar(20),
	[occupation] nvarchar(255),
	[status] nvarchar(20) NOT NULL CONSTRAINT [DF_794d330c9d91c1b647a86e0992f] DEFAULT ('active'),
	[phq9_score] int,
	[severity] nvarchar(32),
	[last_session_at] datetime2(7),
	[total_sessions] int NOT NULL CONSTRAINT [DF_9b7a777c2b58e737ef592e16dde] DEFAULT ((0)),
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
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_73e6d4b433ee929800d7a1ae6b3] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_fb291545a3dc6708bd43c4b99ec] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64) NOT NULL,
	[status] nvarchar(20) NOT NULL CONSTRAINT [DF_891298bbb5e29cf93dbd40d5262] DEFAULT ('pending'),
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
	CONSTRAINT [PK_a10611f5c871549e66b94f9f252] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [counselor_approvals] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_acea703a0ec14200d680967628a] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_e36f753096dff6f0960828b2e49] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[counselor_id] nvarchar(64) NOT NULL,
	[status] nvarchar(32) NOT NULL CONSTRAINT [DF_85ec890d3899ba391d1f9164334] DEFAULT ('pending'),
	[reviewed_by] nvarchar(64),
	[reviewed_at] datetime2(7),
	[reason] nvarchar(1000),
	CONSTRAINT [PK_ff90d9906117cfe30139fe4d892] PRIMARY KEY([id]),
	CONSTRAINT [CK_ca_status] CHECK (([status]='rejected' OR [status]='approved' OR [status]='pending'))
);
--> statement-breakpoint
CREATE TABLE [counselor_keys] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_41793d6701c930376cb33fff890] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_54b8e386b604f72571762bf1e22] DEFAULT (getdate()),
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
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_1f22c7b7b86d934f27884c74a6b] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_0632d5e3180d97caeadff1ddb23] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[title] nvarchar(255),
	[specialty] ntext,
	[rating] decimal(2,1) NOT NULL CONSTRAINT [DF_c9b515b33441b1d6b21937323f4] DEFAULT ((0)),
	[total_sessions] int NOT NULL CONSTRAINT [DF_54e100ee8326d915a37cc37cb77] DEFAULT ((0)),
	[price_per_session] int NOT NULL CONSTRAINT [DF_e27a643b74284ff80e6e13a03ed] DEFAULT ((0)),
	[experience_years] int NOT NULL CONSTRAINT [DF_1e0099cd227ef0d9080d0331b9c] DEFAULT ((0)),
	[bio] nvarchar(4000),
	[approach] nvarchar(255),
	[languages] ntext,
	[certifications] ntext,
	[next_available_at] datetime2(7),
	[education] ntext,
	[population_suitability] ntext,
	[crisis_competent] bit NOT NULL CONSTRAINT [DF_f5ca7f0a072875d7227573127f7] DEFAULT ((0)),
	[max_severity] nvarchar(32),
	[treatment_modalities] ntext,
	[session_formats] ntext,
	[location] nvarchar(255),
	[response_time] nvarchar(100),
	[course_count] int NOT NULL CONSTRAINT [DF_358b42cf67876241a0609bf55ca] DEFAULT ((0)),
	CONSTRAINT [PK_8bb35f9923ab6d90f982b399cd5] PRIMARY KEY([id]),
	CONSTRAINT [UQ_b9b371ffdc488d632a0f46f9f34] UNIQUE([user_id])
);
--> statement-breakpoint
CREATE TABLE [courses] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_f333f9047acd049641eba7f1c00] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_2a0e895f16991fcb064052b020b] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[title] nvarchar(500) NOT NULL,
	[subtitle] nvarchar(500),
	[image] nvarchar(500),
	[image_public_id] nvarchar(200),
	[price] int NOT NULL CONSTRAINT [DF_dc0bdd37761fb4a4fe0e7ff8b2c] DEFAULT ((0)),
	[price_label] nvarchar(100),
	[original_price] nvarchar(100),
	[category] nvarchar(100),
	[level] nvarchar(100),
	[description] nvarchar(4000),
	[outcomes] ntext,
	[duration] nvarchar(100),
	[sessions] int,
	[certificate] bit NOT NULL CONSTRAINT [DF_029e98059169895755e2aa5de42] DEFAULT ((0)),
	[featured] bit NOT NULL CONSTRAINT [DF_eff6361b1cb9c2b8a98e31ea93c] DEFAULT ((0)),
	[counselor_id] nvarchar(64),
	CONSTRAINT [PK_3f70a487cc718ad8eda4e6d58c9] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [crisis_resources] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_e86dd0bf96bb25d86c9430422d3] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_e126471273eca0ffa169dae6e1a] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[name] nvarchar(255) NOT NULL,
	[phone] nvarchar(100) NOT NULL,
	[availability] nvarchar(100),
	[languages] ntext,
	[region] nvarchar(100),
	[type] nvarchar(32) NOT NULL CONSTRAINT [DF_c6fc1aa98cd056da43be6542516] DEFAULT ('crisis'),
	[description] nvarchar(2000),
	CONSTRAINT [PK_c8bbd24dedb06642db2dc5abcfc] PRIMARY KEY([id]),
	CONSTRAINT [CK_cr_type] CHECK (([type]='text' OR [type]='facility' OR [type]='psychological' OR [type]='emergency' OR [type]='crisis'))
);
--> statement-breakpoint
CREATE TABLE [curriculum_sessions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_5162f4140b3ab8bb756eb2cf658] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_15a858db7009089b3307da7111e] DEFAULT (getdate()),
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
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_88e5ced9766aea95eaf356674f0] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_0e9216cf512325a826141e9096e] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[name] nvarchar(255) NOT NULL,
	[short_title] nvarchar(255),
	[description] nvarchar(4000),
	[session_count] int NOT NULL CONSTRAINT [DF_5453fd7b0a42c1735572c2bfb06] DEFAULT ((1)),
	[session_duration_min] int NOT NULL CONSTRAINT [DF_2c98c1d2a14c549b92ce16e71c3] DEFAULT ((50)),
	[min_severity] nvarchar(32) NOT NULL CONSTRAINT [DF_8047dc4b102dbe8310a8249f18c] DEFAULT ('mild'),
	[max_severity] nvarchar(32) NOT NULL CONSTRAINT [DF_2ee6add1eab1d4cc5bee76b5841] DEFAULT ('severe'),
	[target_specialty] ntext,
	[population_suitability] ntext,
	[techniques] ntext,
	[source] nvarchar(500),
	[sessions] ntext,
	CONSTRAINT [PK_53e308efb928aa0a7768f34c232] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [data_retention_policies] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_e51e1f07980226a0a4fc3d47e6c] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_6d523809adb4a81328b9630d265] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[entity] nvarchar(64) NOT NULL,
	[retention_days] int NOT NULL,
	[action] nvarchar(16) NOT NULL,
	[is_medical] bit NOT NULL CONSTRAINT [DF_4746faac5bc20f4ad70fbaa0ef5] DEFAULT ((0)),
	[cutoff_column] nvarchar(64) NOT NULL CONSTRAINT [DF_548c299aa9488f4eea69eaf73ff] DEFAULT ('created_at'),
	[last_run_at] datetime2(7),
	[last_row_count] int,
	CONSTRAINT [PK_f0272039a89c1c0aa616aedeaf5] PRIMARY KEY([id]),
	CONSTRAINT [UQ_bb7c5d65763fd1ce173448cd0d1] UNIQUE([entity])
);
--> statement-breakpoint
CREATE TABLE [deletion_requests] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_4a3fcbd7c967365e42ce9e1302e] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_a4132e9c74d3510964267167b90] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[status] nvarchar(16) NOT NULL CONSTRAINT [DF_34a9914b7a240aac697ebcf9679] DEFAULT ('pending'),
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
CREATE TABLE [enrollments] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_a8e683f4ec73be1353dcc1b6e35] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_bb562e9149327e02cc846a7ed46] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[curriculum_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64),
	[status] nvarchar(20) NOT NULL CONSTRAINT [DF_3816714ab4c719d70e6b8487442] DEFAULT ('active'),
	[progress] int NOT NULL CONSTRAINT [DF_632512da520172fedfa48886118] DEFAULT ((0)),
	[started_at] datetime2(7),
	CONSTRAINT [PK_7c0f752f9fb68bf6ed7367ab00f] PRIMARY KEY([id]),
	CONSTRAINT [CK_en_progress] CHECK (([progress]>=(0) AND [progress]<=(100))),
	CONSTRAINT [CK_en_status] CHECK (([status]='dropped' OR [status]='paused' OR [status]='completed' OR [status]='active'))
);
--> statement-breakpoint
CREATE TABLE [exercises] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_7fc8aeba1050d15cd387df42276] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_2fcc15757e85efcd8d0f538c821] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64),
	[title] nvarchar(500) NOT NULL,
	[description] nvarchar(2000),
	[due_date] date,
	[session_id] nvarchar(64),
	[status] nvarchar(20) NOT NULL CONSTRAINT [DF_fe3494df72aa87107a31452547a] DEFAULT ('assigned'),
	[submitted_at] datetime2(7),
	[answer] ntext,
	[grade_score] int,
	[grade_feedback] nvarchar(2000),
	[graded_by] nvarchar(64),
	CONSTRAINT [PK_c4c46f5fa89a58ba7c2d894e3c3] PRIMARY KEY([id]),
	CONSTRAINT [CK_ex_status] CHECK (([status]='graded' OR [status]='submitted' OR [status]='in_progress' OR [status]='assigned'))
);
--> statement-breakpoint
CREATE TABLE [exposure_hierarchies] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_716188e8dff0abe4b44e3b96e56] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_f86443d482dc6001178430ce7ee] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[site] nvarchar(500),
	[situational_type] nvarchar(16) NOT NULL CONSTRAINT [DF_5d759cfd772d1cd54076fa981ef] DEFAULT ('in-vivo'),
	[suds_before] int NOT NULL CONSTRAINT [DF_4249c1cd758681cff0a4fc4e580] DEFAULT ((50)),
	[suds_after] int,
	[suds_peak] int,
	[safety_behaviors] ntext,
	[exercise_date] datetime2(7),
	[note] nvarchar(2000),
	[is_completed] bit NOT NULL CONSTRAINT [DF_45b613860e90857fb32c2bea5e3] DEFAULT ((0)),
	CONSTRAINT [PK_df3034693187eeb6a70cf9951ac] PRIMARY KEY([id]),
	CONSTRAINT [CK_eh_suds] CHECK (([suds_before]>=(0) AND [suds_before]<=(100))),
	CONSTRAINT [CK_eh_type] CHECK (([situational_type]='interoceptive' OR [situational_type]='imaginal' OR [situational_type]='in-vivo'))
);
--> statement-breakpoint
CREATE TABLE [faq] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_71139463ff3712f74f5cd6807ef] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_f48b63178c47a8acfc3f7462d15] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[question] nvarchar(500) NOT NULL,
	[answer] nvarchar(4000) NOT NULL,
	[position] int NOT NULL CONSTRAINT [DF_80c1e5aa31f4525da544c0d4c3c] DEFAULT ((0)),
	CONSTRAINT [PK_d6f5a52b1a96dd8d0591f9fbc47] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [gad7_assessments] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_7fe6c690700fba9099b0180f343] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_4c33db984d18de2dc5b01f209ed] DEFAULT (getdate()),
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
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_fddd4248dd9d538c57dfb6bd1aa] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_1e5b845d87d8243e8f57fe26a37] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[assessment_id] nvarchar(64) NOT NULL,
	[question_number] int NOT NULL,
	[value] int NOT NULL,
	CONSTRAINT [PK_71882a3da823a6878eb9e57b881] PRIMARY KEY([id]),
	CONSTRAINT [CK_gr_qnum] CHECK (([question_number]>=(1) AND [question_number]<=(7))),
	CONSTRAINT [CK_gr_value] CHECK (([value]>=(0) AND [value]<=(3)))
);
--> statement-breakpoint
CREATE TABLE [handout_definitions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_1e766f0763917be08ef1337837a] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_6aef5efd3022a858ca6d36617f0] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[title] nvarchar(500) NOT NULL,
	[category] nvarchar(100) NOT NULL CONSTRAINT [DF_b4c14c56c3128f6c312f076be25] DEFAULT ('general'),
	[duration] nvarchar(100),
	[source] nvarchar(500),
	[description] nvarchar(2000),
	[fields] ntext,
	[scope] nvarchar(16) NOT NULL CONSTRAINT [DF_bb79e1d8a7da2dba217254277d2] DEFAULT ('global'),
	[created_by_id] nvarchar(64),
	[version] int NOT NULL CONSTRAINT [DF_0e08af1366e441286e2f01fa528] DEFAULT ((1)),
	CONSTRAINT [PK_0b621796ae3217990a91c4a69d2] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [handout_submissions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_0c5e79340ca8191822be6a3a29f] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_21888a0d55c223d935886e38cc6] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[handout_id] nvarchar(64) NOT NULL,
	[session_id] nvarchar(64),
	[values] ntext,
	[status] nvarchar(20) NOT NULL CONSTRAINT [DF_c1391424fe6c9e1c76f76e0a740] DEFAULT ('draft'),
	[reviewed_by] nvarchar(64),
	[feedback] nvarchar(2000),
	CONSTRAINT [PK_7999a262ec0af9a953cdf0aa6d3] PRIMARY KEY([id]),
	CONSTRAINT [CK_hs_status] CHECK (([status]='reviewed' OR [status]='submitted' OR [status]='draft'))
);
--> statement-breakpoint
CREATE TABLE [home_videos] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_home_videos_created_at] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_home_videos_updated_at] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[title] nvarchar(255),
	[duration_label] nvarchar(100),
	[provider] nvarchar(16) NOT NULL,
	[src] nvarchar(500) NOT NULL,
	[poster] nvarchar(500) NOT NULL,
	[poster_public_id] nvarchar(200),
	[video_public_id] nvarchar(200),
	[published] bit NOT NULL CONSTRAINT [DF_home_videos_published] DEFAULT ((1)),
	CONSTRAINT [PK_home_videos] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [how_it_works] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_aed872b3849ba0077c50c0d0440] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_b7073fdd0b294786d9acdd7e40e] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[position] int NOT NULL CONSTRAINT [DF_42d700e09ccd5df5f0fc65d7d8c] DEFAULT ((0)),
	[title] nvarchar(500) NOT NULL,
	[description] nvarchar(4000),
	[icon] nvarchar(100),
	CONSTRAINT [PK_d9ea068920a21150d6c11198dea] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [maintenance_plans] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_f61f580e971a58065466a2cbb8b] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_f02e00b58fb4ad0a5a132ea3911] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[relapse_prevention] ntext,
	[follow_up_intervals] ntext,
	[self_management] ntext,
	[end_date] date,
	[total_active_sessions] int NOT NULL CONSTRAINT [DF_214fe2d88b0840f86901821d260] DEFAULT ((0)),
	[created_by] nvarchar(64),
	CONSTRAINT [PK_bc2a330993cedb65505a154ac5d] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [mood_logs] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_6949e5707079d4baa39198e8602] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_a272f418e655b6ba4fe3e1b09ea] DEFAULT (getdate()),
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
CREATE TABLE [notification_logs] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_22c1abba38dee0c11c83d939b19] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_2f1034498309ba56735230d15a8] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[event_type] nvarchar(64) NOT NULL,
	[channel] nvarchar(16) NOT NULL,
	[status] nvarchar(16) NOT NULL CONSTRAINT [DF_feb65e9636ac2c4e59a863c3a39] DEFAULT ('queued'),
	[provider_id] nvarchar(256),
	[error_message] nvarchar(1000),
	[sent_at] datetime2(7),
	[delivered_at] datetime2(7),
	CONSTRAINT [PK_19c524e644cdeaebfcffc284871] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [notification_preferences] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_1016bd6856212e1a5d5827e00b9] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_5a718fe4650808c0eb2f177e4fb] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[email_enabled] bit NOT NULL CONSTRAINT [DF_3305f5ecd6b81662431926194fd] DEFAULT ((1)),
	[sms_enabled] bit NOT NULL CONSTRAINT [DF_ad2317a930314cdd9ded0dcd71d] DEFAULT ((1)),
	[web_push_enabled] bit NOT NULL CONSTRAINT [DF_e30237e33e07605496e667b3a7a] DEFAULT ((1)),
	[in_app_enabled] bit NOT NULL CONSTRAINT [DF_132b5da3800c98087b13b35cdf1] DEFAULT ((1)),
	[phone_number] nvarchar(20),
	[phone_verified_at] datetime2(7),
	[quiet_hours_start] nvarchar(5),
	[quiet_hours_end] nvarchar(5),
	[web_push_subscription] nvarchar(4000),
	[locale] nvarchar(8) NOT NULL CONSTRAINT [DF_66b6d3f92591d5a43d52f22011d] DEFAULT ('vi'),
	CONSTRAINT [PK_e94e2b543f2f218ee68e4f4fad2] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [partners] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_336a22042de3d9e5a1ef9fe2d2c] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_2fb45fea3467b97933d637ef176] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[name] nvarchar(255) NOT NULL,
	[logo] nvarchar(500),
	[image_public_id] nvarchar(200),
	[url] nvarchar(500),
	[type] nvarchar(50) CONSTRAINT [DF_f3d75b59fec91a3228a799509e8] DEFAULT ('association'),
	CONSTRAINT [PK_998645b20820e4ab99aeae03b41] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [phq9_assessments] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_6a067f67fb0e782b370915c9a8e] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_c1a49cb1b6ea0309f3f376a35fa] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[score] int NOT NULL,
	[severity] nvarchar(32) NOT NULL,
	[crisis] bit NOT NULL CONSTRAINT [DF_f84acc15a51a46d20cf1e39f786] DEFAULT ((0)),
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
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_b16cf27808ff757fb1f78126b42] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_38ab96d3bcc7fe00547f140e538] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[assessment_id] nvarchar(64) NOT NULL,
	[question_number] int NOT NULL,
	[value] int NOT NULL,
	CONSTRAINT [PK_eda42a7580f1c4d41203ff46097] PRIMARY KEY([id]),
	CONSTRAINT [CK_pr_qnum] CHECK (([question_number]>=(1) AND [question_number]<=(9))),
	CONSTRAINT [CK_pr_value] CHECK (([value]>=(0) AND [value]<=(3)))
);
--> statement-breakpoint
CREATE TABLE [platform_stats] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_1671f6a1f6b76b4d6fb3687325a] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_9c495139cbea30c469d18e3aa09] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[key] nvarchar(64) NOT NULL,
	[value] int NOT NULL CONSTRAINT [DF_6b50630cd4d8149e7c3a6b0cee7] DEFAULT ((0)),
	[suffix] nvarchar(20),
	[label] nvarchar(255) NOT NULL,
	[source] nvarchar(255),
	[icon] nvarchar(100),
	CONSTRAINT [PK_b9b4e7668b280926973ebf31619] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [probe_ts] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL,
	CONSTRAINT [PK__probe_ts__3213E83F3F73866D] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [problem_lists] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_a8d8b4f689cba1cc7ee6c0cc49a] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_5f89f271e436a95bd163dfcdfb8] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[session_id] nvarchar(64),
	[item] nvarchar(1000) NOT NULL,
	[priority] int NOT NULL CONSTRAINT [DF_f1564fc4a9ae9531a17fd7aba65] DEFAULT ((3)),
	[status] nvarchar(20) NOT NULL CONSTRAINT [DF_1176fddefa4f2dc3cdb3bd269a8] DEFAULT ('open'),
	[goal_linked] nvarchar(1000),
	[created_by] nvarchar(64),
	CONSTRAINT [PK_bf4a4588bedf0fe97a997236f56] PRIMARY KEY([id]),
	CONSTRAINT [CK_pl_status] CHECK (([status]='resolved' OR [status]='addressed' OR [status]='open'))
);
--> statement-breakpoint
CREATE TABLE [problem_solving_records] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_b844bb441e794915a870c54d20c] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_8baa3adcd4ed808bb087971ed4c] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[solved_step] nvarchar(1) NOT NULL CONSTRAINT [DF_88d69135a2883e5a688e241fa53] DEFAULT ('S'),
	[situation] nvarchar(2000),
	[options_considered] ntext,
	[chosen_solution] nvarchar(2000),
	[implementation_status] nvarchar(20) NOT NULL CONSTRAINT [DF_b792dea0e40ddef597d84a9b307] DEFAULT ('pending'),
	[implementation_note] nvarchar(2000),
	[session_id] nvarchar(64),
	CONSTRAINT [PK_fc9d135167af7a59a37307a0ccf] PRIMARY KEY([id]),
	CONSTRAINT [CK_psr_status] CHECK (([implementation_status]='done' OR [implementation_status]='in_progress' OR [implementation_status]='pending')),
	CONSTRAINT [CK_psr_step] CHECK (([solved_step]='D' OR [solved_step]='E' OR [solved_step]='V' OR [solved_step]='L' OR [solved_step]='O' OR [solved_step]='S'))
);
--> statement-breakpoint
CREATE TABLE [quiz_assignments] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_4722c785523d6370e3cb11c7523] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_7f21a860d9c661e2da98a547688] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[therapist_id] nvarchar(64),
	[client_id] nvarchar(64) NOT NULL,
	[client_name] nvarchar(255),
	[course_id] nvarchar(64),
	[session_id] int,
	[quiz_id] nvarchar(64) NOT NULL,
	[due_date] datetime2(7),
	[status] nvarchar(20) NOT NULL CONSTRAINT [DF_98d7eed9a2ecb1eea8bf917c138] DEFAULT ('assigned'),
	[score] int,
	[max_score] int,
	[completed_at] datetime2(7),
	CONSTRAINT [PK_568d92e1e614b1fb9f4a90972db] PRIMARY KEY([id]),
	CONSTRAINT [CK_qa_status] CHECK (([status]='completed' OR [status]='in_progress' OR [status]='assigned'))
);
--> statement-breakpoint
CREATE TABLE [quiz_attempts] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_881cedff5c964470b159fddaa9f] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_13a9f0d7a322997e25026953ca7] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[assignment_id] nvarchar(64) NOT NULL,
	[started_at] datetime2(7),
	[submitted_at] datetime2(7),
	[score] int,
	[max_score] int,
	[passed] bit NOT NULL CONSTRAINT [DF_78c1c6b7e4397ada0bdc16ab65f] DEFAULT ((0)),
	[responses] ntext,
	CONSTRAINT [PK_a84a93fb092359516dc5b325b90] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [quiz_questions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_814ccc5770dcd39ebf849455ba6] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_65b7567ffef3d9fcd87c9e49e59] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[quiz_id] nvarchar(64),
	[type] nvarchar(16) NOT NULL,
	[prompt] nvarchar(2000) NOT NULL,
	[points] int NOT NULL CONSTRAINT [DF_7f7bd83bf726954460fb75c310e] DEFAULT ((1)),
	[explanation] nvarchar(4000),
	[topic] nvarchar(100),
	[scope] nvarchar(64) NOT NULL CONSTRAINT [DF_896598cf273a790b94227782faa] DEFAULT ('global'),
	[payload] ntext,
	[created_by] nvarchar(64),
	CONSTRAINT [PK_ec0447fd30d9f5c182e7653bfd3] PRIMARY KEY([id]),
	CONSTRAINT [CK_qqp_type] CHECK (([type]='wheel' OR [type]='memory' OR [type]='video' OR [type]='audio' OR [type]='likert' OR [type]='hotspot' OR [type]='flashcard' OR [type]='wordbank' OR [type]='ordering' OR [type]='fillblank' OR [type]='matching' OR [type]='truefalse' OR [type]='multi' OR [type]='mcq'))
);
--> statement-breakpoint
CREATE TABLE [quizzes] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_85ee51b94b5389270b12082bb11] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_1cf9a55f3291b0b507ac20c68f9] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[title] nvarchar(500) NOT NULL,
	[description] nvarchar(2000),
	[passing_score] int NOT NULL CONSTRAINT [DF_58a1e45bd3e21d3aaa825c678ac] DEFAULT ((70)),
	[show_feedback] nvarchar(20) NOT NULL CONSTRAINT [DF_f1fb2bf16e540faadd13d6e12e9] DEFAULT ('after-submit'),
	CONSTRAINT [PK_b24f0f7662cf6b3a0e7dba0a1b4] PRIMARY KEY([id]),
	CONSTRAINT [CK_qz_pass] CHECK (([passing_score]>=(0) AND [passing_score]<=(100)))
);
--> statement-breakpoint
CREATE TABLE [rate_limit_settings] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_524aed8c3072b132f2e14238a5e] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_3f31b7bb383ae7e850e5b7e0d94] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[setting_key] nvarchar(50) NOT NULL,
	[is_disabled] bit NOT NULL CONSTRAINT [DF_e7bd9a0d771193f8dbdf245059f] DEFAULT ((0)),
	[disabled_reason] nvarchar(500),
	[disabled_by] nvarchar(64),
	[expires_at] datetime2(0),
	CONSTRAINT [PK_6f93c172b9d5b51073727b1dd91] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [recurring_rules] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_adbcf8ea461a61eae88d7bce0d5] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_00d3d4c62c2f076945c25f74a0a] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[frequency] nvarchar(20) NOT NULL CONSTRAINT [DF_1668682fa2a6a0942d51371c26c] DEFAULT ('weekly'),
	[interval] int NOT NULL CONSTRAINT [DF_15c90cf6c33002d89d6e0e9f58c] DEFAULT ((1)),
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
CREATE TABLE [refresh_tokens] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_c99b2ad787be686915517fb8bc4] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_7fdf4bba1511899cb9201d8e912] DEFAULT (getdate()),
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
CREATE TABLE [relaxation_practice_logs] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_4459401981b4c62648106f6ca39] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_a999dbdb4f7ee68f260a1de25b4] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[technique] nvarchar(32) NOT NULL,
	[duration_min] int NOT NULL CONSTRAINT [DF_309778e013c84c6cbde70302da5] DEFAULT ((10)),
	[practiced_at] datetime2(7) NOT NULL,
	[self_rated_relief] int,
	[note] nvarchar(2000),
	CONSTRAINT [PK_1b5913c532bf31db24b8f8af9db] PRIMARY KEY([id]),
	CONSTRAINT [CK_rpl_tech] CHECK (([technique]='imagery' OR [technique]='deep-breathing' OR [technique]='pmr'))
);
--> statement-breakpoint
CREATE TABLE [safety_plans] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_ba34d6ec09c6255c10e9c8a1f96] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_1536d14f9e0da250255ec64f6d5] DEFAULT (getdate()),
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
	[completion_percent] int NOT NULL CONSTRAINT [DF_391250ee92d2cf126d07c814e3a] DEFAULT ((0)),
	[is_active] bit NOT NULL CONSTRAINT [DF_7a047b12acdf509ea6daecef624] DEFAULT ((1)),
	[created_by] nvarchar(64),
	CONSTRAINT [PK_20b0f16be4a56d72a0573175c61] PRIMARY KEY([id]),
	CONSTRAINT [CK_sp_pct] CHECK (([completion_percent]>=(0) AND [completion_percent]<=(100)))
);
--> statement-breakpoint
CREATE TABLE [suicide_risk_assessments] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_fe62ad3c8cc3f06283d5679783f] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_f08ed66180d95c7ba0be7e683ec] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[ideation] bit NOT NULL CONSTRAINT [DF_cb7331b6e2a8594913c9f6983a4] DEFAULT ((0)),
	[reasons_for_living] bit NOT NULL CONSTRAINT [DF_1598046a19f73c75bebccf3e959] DEFAULT ((0)),
	[intent] bit NOT NULL CONSTRAINT [DF_6a79647c78752418f5f88526fda] DEFAULT ((0)),
	[plan] bit NOT NULL CONSTRAINT [DF_b7de9a3a5aa8c8e3c84827c674f] DEFAULT ((0)),
	[hopelessness] bit NOT NULL CONSTRAINT [DF_35d9e0d30ee39fbea80a1677a45] DEFAULT ((0)),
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
CREATE TABLE [supervisor_counselor] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_5128d1838529c687a5dff7e44ba] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_d22adebf1a0e5bc98e343da67ab] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[supervisor_id] nvarchar(64) NOT NULL,
	[counselor_id] nvarchar(64) NOT NULL,
	CONSTRAINT [PK_8fae667779419c1452b2a0cc1f1] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [supervisor_profiles] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_6dfa1fa3bb29f95bb9f3b135a78] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_a90b166ffbb77d3bb4903465479] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[user_id] nvarchar(64) NOT NULL,
	[title] nvarchar(255),
	[bio] nvarchar(2000),
	[specialties] ntext,
	CONSTRAINT [PK_906182b01d855c8d73084009fb1] PRIMARY KEY([id]),
	CONSTRAINT [UQ_9645ff58ee9bdaf05817f850229] UNIQUE([user_id])
);
--> statement-breakpoint
CREATE TABLE [testimonials] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_5b0c3d8109e0a18c6d33a77cafe] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_246dc1cb3f1b6bcf7e71d097377] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[name] nvarchar(255) NOT NULL,
	[role] nvarchar(255),
	[content] nvarchar(4000),
	[rating] int NOT NULL CONSTRAINT [DF_6bbaa0d71dfc5181a2673025cd5] DEFAULT ((5)),
	[avatar] nvarchar(500),
	[image_public_id] nvarchar(200),
	CONSTRAINT [PK_63b03c608bd258f115a0a4a1060] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [therapy_sessions] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_c747ed01629aca4d9c23f33e84c] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_6ff3f95e6e094dcf22abbf8235b] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64),
	[client_name] nvarchar(255),
	[counselor_id] nvarchar(64),
	[course_id] nvarchar(64),
	[session_number] int,
	[title] nvarchar(500),
	[scheduled_at] datetime2(7),
	[duration_min] int NOT NULL CONSTRAINT [DF_64fb5ad2e21fa83a95fb74d7815] DEFAULT ((50)),
	[status] nvarchar(20) NOT NULL CONSTRAINT [DF_15bd2dd3a7c101868d400d525eb] DEFAULT ('scheduled'),
	[type] nvarchar(20) NOT NULL CONSTRAINT [DF_df6dc7a24f1a9db04362d04de29] DEFAULT ('video'),
	[video_url] nvarchar(500),
	[notes] nvarchar(4000),
	[recurring_rule_id] nvarchar(64),
	CONSTRAINT [PK_6fe6d9add6f1790d13c7946d1cf] PRIMARY KEY([id]),
	CONSTRAINT [CK_ts_status] CHECK (([status]='no-show' OR [status]='cancelled' OR [status]='completed' OR [status]='in_progress' OR [status]='scheduled'))
);
--> statement-breakpoint
CREATE TABLE [thought_records] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_97d77c8473f9f44e4057894760c] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_8f323956ea67b6484d41e12884f] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[client_id] nvarchar(64) NOT NULL,
	[kind] nvarchar(16) NOT NULL CONSTRAINT [DF_419cd5853de5d3332e117e26598] DEFAULT ('3col'),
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
CREATE TABLE [treatment_curricula] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_9126e0aac8fef682d22d838665e] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_1665c9569c96d68dee020c79da6] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[title] nvarchar(500) NOT NULL,
	[short_title] nvarchar(255),
	[summary] nvarchar(4000),
	[target_specialty] ntext,
	[min_severity] nvarchar(32) NOT NULL CONSTRAINT [DF_4c2b535e0ad38a0a2d3861d6ba7] DEFAULT ('mild'),
	[max_severity] nvarchar(32) NOT NULL CONSTRAINT [DF_37c89d59a614150e1a99b6acd20] DEFAULT ('severe'),
	[population_suitability] ntext,
	[session_count] int NOT NULL CONSTRAINT [DF_4be350410e1e0be11ab2da1b962] DEFAULT ((1)),
	[session_duration_min] int NOT NULL CONSTRAINT [DF_4b971c67c0f456aea611bb94255] DEFAULT ((50)),
	[format] nvarchar(32) NOT NULL CONSTRAINT [DF_6930bba95c6513897e9084b3588] DEFAULT ('video'),
	[techniques] ntext,
	[source] nvarchar(500),
	[template_id] nvarchar(64),
	[author_counselor_id] nvarchar(64),
	CONSTRAINT [PK_0ba862e6c1be1b82fce48451336] PRIMARY KEY([id])
);
--> statement-breakpoint
CREATE TABLE [users] (
	[id] nvarchar(64),
	[created_at] datetime2(7) NOT NULL CONSTRAINT [DF_c9b5b525a96ddc2c5647d7f7fa5] DEFAULT (getdate()),
	[updated_at] datetime2(7) NOT NULL CONSTRAINT [DF_6d596d799f9cb9dac6f7bf7c23c] DEFAULT (getdate()),
	[deleted_at] datetime2(7),
	[email] nvarchar(255) NOT NULL,
	[password_hash] nvarchar(255) NOT NULL,
	[full_name] nvarchar(255) NOT NULL,
	[phone] nvarchar(20),
	[avatar] nvarchar(500),
	[image_public_id] nvarchar(200),
	[role] nvarchar(20) NOT NULL,
	[status] nvarchar(20) NOT NULL CONSTRAINT [DF_3676155292d72c67cd4e090514f] DEFAULT ('active'),
	[failed_login_attempts] int NOT NULL CONSTRAINT [DF_89b16e8d4a327c17ccf9e7d7ac5] DEFAULT ((0)),
	[locked_until] datetime2(7),
	[last_login_at] datetime2(7),
	[joined_at] datetime2(7),
	CONSTRAINT [PK_a3ffb1c0c8416b9fc6f907b7433] PRIMARY KEY([id]),
	CONSTRAINT [UQ_97672ac88f789774dd47f7c8be3] UNIQUE([email]),
	CONSTRAINT [CK_users_role] CHECK (([role]='admin' OR [role]='supervisor' OR [role]='therapist' OR [role]='client')),
	CONSTRAINT [CK_users_status] CHECK (([status]='locked' OR [status]='inactive' OR [status]='active'))
);
--> statement-breakpoint
ALTER TABLE [chat_messages] ADD CONSTRAINT [FK_0b7e57fe586503d477a8d5adaed] FOREIGN KEY ([thread_id]) REFERENCES [chat_threads]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [chat_messages] ADD CONSTRAINT [FK_9e5fc47ecb06d4d7b84633b1718] FOREIGN KEY ([sender_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [maintenance_plans] ADD CONSTRAINT [FK_130f85ae9ff17b9e128a596847d] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [quiz_questions] ADD CONSTRAINT [FK_14c6d2b8f5be0bdb406a3895bb4] FOREIGN KEY ([quiz_id]) REFERENCES [quizzes]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [handout_submissions] ADD CONSTRAINT [FK_1f51814d1293f3f9ae9cee8cd01] FOREIGN KEY ([client_id]) REFERENCES [users]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [handout_submissions] ADD CONSTRAINT [FK_be76ef66306e53d6756ba0ab59a] FOREIGN KEY ([handout_id]) REFERENCES [handout_definitions]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [mood_logs] ADD CONSTRAINT [FK_268944254b7a13557227d3aaf1a] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [client_profiles] ADD CONSTRAINT [FK_28e6f67959817af010ce27e73fa] FOREIGN KEY ([assigned_counselor_id]) REFERENCES [users]([id]) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE [client_profiles] ADD CONSTRAINT [FK_542bfcd136b7ef76af7e4edf1d7] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [phq9_assessments] ADD CONSTRAINT [FK_29532070fbbe7f8307ea1b4c1ec] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [chat_threads] ADD CONSTRAINT [FK_2f000a59162297c819fa8e520c4] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [chat_threads] ADD CONSTRAINT [FK_d4e2ed28335687dac6f6d551a16] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [connection_requests] ADD CONSTRAINT [FK_35c13799082f34ac48e54d3195e] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [connection_requests] ADD CONSTRAINT [FK_3eeaaf035a0536dbf1c04c293a3] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [refresh_tokens] ADD CONSTRAINT [FK_3ddc983c5f7bcf132fd8732c3f4] FOREIGN KEY ([user_id]) REFERENCES [users]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [problem_solving_records] ADD CONSTRAINT [FK_3f352039920f046f53a92aa300a] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [treatment_curricula] ADD CONSTRAINT [FK_44c9e6b1508f99db43cf6dfd4a3] FOREIGN KEY ([author_counselor_id]) REFERENCES [users]([id]) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE [counselor_approvals] ADD CONSTRAINT [FK_4ae245d74a17d0cba7813505819] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [relaxation_practice_logs] ADD CONSTRAINT [FK_50d225e1558e9c9a692a111e79e] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [chat_system_events] ADD CONSTRAINT [FK_5637d9fd00ad4c33742f7f7cff5] FOREIGN KEY ([thread_id]) REFERENCES [chat_threads]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [therapy_sessions] ADD CONSTRAINT [FK_57d40e1449fb7cbc1e5d824cee4] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE [therapy_sessions] ADD CONSTRAINT [FK_a2faed24d7631f722274f5ab71a] FOREIGN KEY ([recurring_rule_id]) REFERENCES [recurring_rules]([id]) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE [therapy_sessions] ADD CONSTRAINT [FK_becf2518ca45977a271bd404939] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [supervisor_counselor] ADD CONSTRAINT [FK_5a1869832f9508bde1677167039] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [supervisor_counselor] ADD CONSTRAINT [FK_9ed6615b2ed1723e58d1848ac58] FOREIGN KEY ([supervisor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [quiz_assignments] ADD CONSTRAINT [FK_5bf38b06a8df059f2d158a966c8] FOREIGN KEY ([quiz_id]) REFERENCES [quizzes]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [quiz_assignments] ADD CONSTRAINT [FK_669c357645d525d49a04d28e82e] FOREIGN KEY ([client_id]) REFERENCES [users]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [notification_preferences] ADD CONSTRAINT [FK_64c90edc7310c6be7c10c96f675] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [enrollments] ADD CONSTRAINT [FK_67b2a2f1194cf05c66ef10a9cf1] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [phq9_responses] ADD CONSTRAINT [FK_71a6c2258b4574ef32567153af9] FOREIGN KEY ([assessment_id]) REFERENCES [phq9_assessments]([id]);--> statement-breakpoint
ALTER TABLE [curriculum_sessions] ADD CONSTRAINT [FK_7d0a2d32dc8d83d485101082e61] FOREIGN KEY ([curriculum_id]) REFERENCES [treatment_curricula]([id]);--> statement-breakpoint
ALTER TABLE [abc_records] ADD CONSTRAINT [FK_7e31d0ff7aa349a1b210553146a] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [case_conceptualizations] ADD CONSTRAINT [FK_868d7c29916f9294f7296b7c74c] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [case_conceptualizations] ADD CONSTRAINT [FK_92734a98420aefe71e7ca0450a1] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [suicide_risk_assessments] ADD CONSTRAINT [FK_92dd28bb411c676aaf267dd943d] FOREIGN KEY ([assessed_by]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [suicide_risk_assessments] ADD CONSTRAINT [FK_b7090ec0f9295a10014af65c96f] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [supervisor_profiles] ADD CONSTRAINT [FK_9645ff58ee9bdaf05817f850229] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [thought_records] ADD CONSTRAINT [FK_9856c140521f3455d99e9bf711b] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [gad7_assessments] ADD CONSTRAINT [FK_9b0c9a625391cfa5bc61dcdfcf8] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [admin_profiles] ADD CONSTRAINT [FK_a3d9676173d45095f26252902b1] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [alerts] ADD CONSTRAINT [FK_ab8ce47f6137bdfdd9d58f6c8e6] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [counselor_profiles] ADD CONSTRAINT [FK_b9b371ffdc488d632a0f46f9f34] FOREIGN KEY ([user_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [exposure_hierarchies] ADD CONSTRAINT [FK_ba68f26b36938d80b923bec4943] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [quiz_attempts] ADD CONSTRAINT [FK_bbe77e285567c54922939069106] FOREIGN KEY ([assignment_id]) REFERENCES [quiz_assignments]([id]) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE [exercises] ADD CONSTRAINT [FK_cb5481099e23e7357260f930dcc] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [safety_plans] ADD CONSTRAINT [FK_ccc173d900f5286f93a6c192a6c] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [problem_lists] ADD CONSTRAINT [FK_cdfd674d0956844aa8dfa12efc7] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [gad7_responses] ADD CONSTRAINT [FK_e7a644dbc36e19abab745d12076] FOREIGN KEY ([assessment_id]) REFERENCES [gad7_assessments]([id]);--> statement-breakpoint
ALTER TABLE [behavioral_activations] ADD CONSTRAINT [FK_f5abe602436e658fff05f93ef9e] FOREIGN KEY ([client_id]) REFERENCES [users]([id]);--> statement-breakpoint
ALTER TABLE [counselor_keys] ADD CONSTRAINT [FK_fe7f6ccdd60717b71349c8d3a27] FOREIGN KEY ([counselor_id]) REFERENCES [users]([id]);--> statement-breakpoint
CREATE INDEX [IDX_0c59d47bf382a1e57348871987] ON [deletion_requests] ([user_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_5668f70acbc68290e61588523f] ON [deletion_requests] ([scheduled_deletion_at],[status]);--> statement-breakpoint
CREATE INDEX [IDX_5708ce3b5a2ae13fa5b5d2ac6f] ON [deletion_requests] ([confirm_token]);--> statement-breakpoint
CREATE INDEX [IDX_130f85ae9ff17b9e128a596847] ON [maintenance_plans] ([client_id]);--> statement-breakpoint
CREATE INDEX [IDX_14c6d2b8f5be0bdb406a3895bb] ON [quiz_questions] ([quiz_id]);--> statement-breakpoint
CREATE INDEX [IDX_69341ce7e6ca607682440e722f] ON [quiz_questions] ([type]);--> statement-breakpoint
CREATE INDEX [IDX_195748660a10579829d326221d] ON [problem_lists] ([client_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_2613d2ec55b763c12594e8144d] ON [behavioral_activations] ([client_id],[scheduled_for]);--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_26bf562aee76b3b1ea2c19eb09] ON [platform_stats] ([key]);--> statement-breakpoint
CREATE INDEX [IDX_28e69918565c0a1db989fa30f6] ON [handout_submissions] ([client_id],[handout_id]);--> statement-breakpoint
CREATE INDEX [IDX_2cfe67205d31598753674ffe2b] ON [suicide_risk_assessments] ([client_id],[assessed_at]);--> statement-breakpoint
CREATE INDEX [IDX_ed3f01b6b1bb86127e380cebe8] ON [suicide_risk_assessments] ([risk_level]);--> statement-breakpoint
CREATE INDEX [IDX_3024e87f0ca2f38b0ec48eaaec] ON [problem_solving_records] ([client_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_3ddc983c5f7bcf132fd8732c3f] ON [refresh_tokens] ([user_id]);--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_a7838d2ba25be1342091b6695f] ON [refresh_tokens] ([token_hash]);--> statement-breakpoint
CREATE INDEX [IDX_48a1a06918f7ce13d5fc8578b8] ON [case_conceptualizations] ([client_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_4a85d553dbb4006bd350ab6f88] ON [audit_logs] ([actor_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_82edbc5f8a1821ff01b8b9c865] ON [audit_logs] ([entity],[entity_id]);--> statement-breakpoint
CREATE INDEX [IDX_587bf9390a14115380b7c066d0] ON [abc_records] ([client_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_59a266e59b36eac27277d2da01] ON [curriculum_sessions] ([curriculum_id],[number]);--> statement-breakpoint
CREATE INDEX [IDX_5f1a9d1eee2684a8ef21db86da] ON [therapy_sessions] ([counselor_id],[scheduled_at]);--> statement-breakpoint
CREATE INDEX [IDX_cdca1e106137b52f8a3fd93bdd] ON [therapy_sessions] ([client_id],[scheduled_at]);--> statement-breakpoint
CREATE INDEX [IDX_6c7749cf9bbb4bb779f8ddc6fd] ON [notification_logs] ([user_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_7f67dd7e3279b40d94f4d29001] ON [notification_logs] ([event_type],[channel],[status]);--> statement-breakpoint
CREATE INDEX [IDX_6f5786b692caa601c219274653] ON [handout_definitions] ([scope],[created_by_id]);--> statement-breakpoint
CREATE INDEX [IDX_b4c14c56c3128f6c312f076be2] ON [handout_definitions] ([category]);--> statement-breakpoint
CREATE INDEX [IDX_758cdb802f1dd7cc80669d3aee] ON [quiz_assignments] ([client_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_790715658ee90620af89ccf5c4] ON [alerts] ([status],[severity]);--> statement-breakpoint
CREATE INDEX [IDX_ab8ce47f6137bdfdd9d58f6c8e] ON [alerts] ([client_id]);--> statement-breakpoint
CREATE INDEX [IDX_852d1e1af545a4ecad4c7961f5] ON [enrollments] ([client_id],[curriculum_id]);--> statement-breakpoint
CREATE INDEX [IDX_85ec890d3899ba391d1f916433] ON [counselor_approvals] ([status]);--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_97672ac88f789774dd47f7c8be] ON [users] ([email]);--> statement-breakpoint
CREATE INDEX [IDX_9768b7b288240c60ebae42b73d] ON [safety_plans] ([client_id],[is_active]);--> statement-breakpoint
CREATE INDEX [IDX_9951760a4cdfa5ae68c8fd41dc] ON [chat_system_events] ([thread_id],[created_at]);--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_a1f9c32a54e51539d195448600] ON [supervisor_counselor] ([supervisor_id],[counselor_id]);--> statement-breakpoint
CREATE INDEX [IDX_adbd8ba7e359d823a79b1ebf6b] ON [gad7_assessments] ([client_id],[assessed_at]);--> statement-breakpoint
CREATE INDEX [IDX_ba68f26b36938d80b923bec494] ON [exposure_hierarchies] ([client_id]);--> statement-breakpoint
CREATE INDEX [IDX_bbe77e285567c5492293906910] ON [quiz_attempts] ([assignment_id]);--> statement-breakpoint
CREATE INDEX [IDX_c4608b7182718a55bb2ca76fd2] ON [exercises] ([client_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_c6fc1aa98cd056da43be654251] ON [crisis_resources] ([type]);--> statement-breakpoint
CREATE INDEX [IDX_c8557fb54e2889181d79c5ad18] ON [chat_threads] ([client_id],[last_message_at]);--> statement-breakpoint
CREATE INDEX [IDX_d5e6b8898bf9502ec36cc8c46e] ON [chat_threads] ([counselor_id],[last_message_at]);--> statement-breakpoint
CREATE INDEX [IDX_ca20030a99d6e95fc1b96aac1b] ON [connection_requests] ([counselor_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_f420650c501cc750e5fe0f67a1] ON [connection_requests] ([client_id],[status]);--> statement-breakpoint
CREATE INDEX [IDX_cda504334a3c3585fdb28bbcb9] ON [phq9_assessments] ([client_id],[assessed_at]);--> statement-breakpoint
CREATE INDEX [IDX_ce46da62a5e412ebd1c0cf332e] ON [articles] ([category]);--> statement-breakpoint
CREATE INDEX [IDX_d9675c51d86e567d2a5cfa1c70] ON [mood_logs] ([client_id],[logged_on]);--> statement-breakpoint
CREATE INDEX [IDX_f1e2bd2742f58995a267252f80] ON [relaxation_practice_logs] ([client_id],[practiced_at]);--> statement-breakpoint
CREATE UNIQUE INDEX [IDX_fc7bc03836324c4b81a365b44e] ON [rate_limit_settings] ([setting_key]);--> statement-breakpoint
CREATE INDEX [IDX_fd091bf3072f070e227a6188a2] ON [thought_records] ([client_id],[created_at]);--> statement-breakpoint
CREATE INDEX [IDX_fd2116a2c1e922ce20984b8e7e] ON [chat_messages] ([thread_id],[created_at]);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_542bfcd136b7ef76af7e4edf1d] ON [client_profiles] ([user_id]) WHERE ([user_id] IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_64c90edc7310c6be7c10c96f67] ON [notification_preferences] ([user_id]) WHERE ([user_id] IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX [UX_notification_preferences_user_id] ON [notification_preferences] ([user_id]);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_9645ff58ee9bdaf05817f85022] ON [supervisor_profiles] ([user_id]) WHERE ([user_id] IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_a3d9676173d45095f26252902b] ON [admin_profiles] ([user_id]) WHERE ([user_id] IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_b9b371ffdc488d632a0f46f9f3] ON [counselor_profiles] ([user_id]) WHERE ([user_id] IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX [REL_fe7f6ccdd60717b71349c8d3a2] ON [counselor_keys] ([counselor_id]) WHERE ([counselor_id] IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX [UX_counselor_keys_counselor_id] ON [counselor_keys] ([counselor_id]);