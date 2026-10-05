import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * InitialSchema — tao toan bo schema CBT Portal.
 *
 * QUY TAC SQL SERVER (xem rule `mssql-typeorm`):
 * - KHONG dung `enum` type. Enum duoc mo phong bang cot varchar/nvarchar
 *   + CHECK constraint.
 * - LUON dung `nvarchar` de giu dau tieng Viet.
 * - `nvarchar(max)` cho payload `simple-json` lon.
 * - Forward-only: co `down()` de rollback duoc, nhung production chi chay
 *   `npm run migration:run`.
 */
export class InitialSchema1700000000000 implements MigrationInterface {
  name = 'InitialSchema1700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // ─── Identity & Access ────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE users (
        id                    nvarchar(64)   NOT NULL,
        email                 nvarchar(255)  NOT NULL,
        password_hash         nvarchar(255)  NOT NULL,
        full_name             nvarchar(255)  NOT NULL,
        phone                 nvarchar(20)   NULL,
        avatar                nvarchar(500)  NULL,
        role                  nvarchar(20)   NOT NULL,
        status                nvarchar(20)   NOT NULL CONSTRAINT DF_users_status DEFAULT 'active',
        failed_login_attempts int            NOT NULL CONSTRAINT DF_users_fla DEFAULT 0,
        locked_until          datetime2      NULL,
        last_login_at         datetime2      NULL,
        joined_at             datetime2      NULL,
        created_at            datetime2      NOT NULL CONSTRAINT DF_users_created DEFAULT SYSUTCDATETIME(),
        updated_at            datetime2      NOT NULL CONSTRAINT DF_users_updated DEFAULT SYSUTCDATETIME(),
        deleted_at            datetime2      NULL,
        CONSTRAINT PK_users PRIMARY KEY (id),
        CONSTRAINT UQ_users_email UNIQUE (email),
        CONSTRAINT CK_users_role CHECK (role IN ('client','therapist','supervisor','admin')),
        CONSTRAINT CK_users_status CHECK (status IN ('active','inactive','locked'))
      )
    `);
    await queryRunner.query(`CREATE INDEX IX_users_role ON users (role)`);

    await queryRunner.query(`
      CREATE TABLE refresh_tokens (
        id         nvarchar(64)  NOT NULL,
        user_id    nvarchar(64)  NOT NULL,
        token_hash nvarchar(128) NOT NULL,
        expires_at datetime2     NOT NULL,
        revoked_at datetime2     NULL,
        user_agent nvarchar(500) NULL,
        ip_address nvarchar(64)  NULL,
        created_at datetime2     NOT NULL CONSTRAINT DF_rt_created DEFAULT SYSUTCDATETIME(),
        updated_at datetime2     NOT NULL CONSTRAINT DF_rt_updated DEFAULT SYSUTCDATETIME(),
        deleted_at datetime2     NULL,
        CONSTRAINT PK_refresh_tokens PRIMARY KEY (id),
        CONSTRAINT UQ_refresh_tokens_hash UNIQUE (token_hash),
        CONSTRAINT FK_refresh_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_refresh_tokens_user ON refresh_tokens (user_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE counselor_profiles (
        id                     nvarchar(64)   NOT NULL,
        user_id                nvarchar(64)   NOT NULL,
        title                  nvarchar(255)  NULL,
        specialty              nvarchar(max)  NULL,
        rating                 decimal(2,1)   NOT NULL CONSTRAINT DF_cp_rating DEFAULT 0,
        total_sessions         int            NOT NULL CONSTRAINT DF_cp_total DEFAULT 0,
        price_per_session      int            NOT NULL CONSTRAINT DF_cp_price DEFAULT 0,
        experience_years       int            NOT NULL CONSTRAINT DF_cp_exp DEFAULT 0,
        bio                    nvarchar(4000) NULL,
        approach               nvarchar(255)  NULL,
        languages              nvarchar(max)  NULL,
        certifications         nvarchar(max)  NULL,
        next_available_at      datetime2      NULL,
        education              nvarchar(max)  NULL,
        population_suitability nvarchar(max)  NULL,
        crisis_competent       bit            NOT NULL CONSTRAINT DF_cp_crisis DEFAULT 0,
        max_severity           nvarchar(32)   NULL,
        treatment_modalities   nvarchar(max)  NULL,
        session_formats        nvarchar(max)  NULL,
        location               nvarchar(255)  NULL,
        response_time          nvarchar(100)  NULL,
        course_count           int            NOT NULL CONSTRAINT DF_cp_courses DEFAULT 0,
        created_at             datetime2      NOT NULL CONSTRAINT DF_cp_created DEFAULT SYSUTCDATETIME(),
        updated_at             datetime2      NOT NULL CONSTRAINT DF_cp_updated DEFAULT SYSUTCDATETIME(),
        deleted_at             datetime2      NULL,
        CONSTRAINT PK_counselor_profiles PRIMARY KEY (id),
        CONSTRAINT UQ_counselor_profiles_user UNIQUE (user_id),
        CONSTRAINT FK_counselor_profiles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE client_profiles (
        id                      nvarchar(64)  NOT NULL,
        user_id                 nvarchar(64)  NOT NULL,
        age                     int           NULL,
        gender                  nvarchar(20)  NULL,
        occupation              nvarchar(255) NULL,
        status                  nvarchar(20)  NOT NULL CONSTRAINT DF_clp_status DEFAULT 'active',
        phq9_score              int           NULL,
        severity                nvarchar(32)  NULL,
        last_session_at         datetime2     NULL,
        total_sessions          int           NOT NULL CONSTRAINT DF_clp_total DEFAULT 0,
        anon_code               nvarchar(32)  NOT NULL,
        assigned_counselor_id   nvarchar(64)  NULL,
        created_at              datetime2     NOT NULL CONSTRAINT DF_clp_created DEFAULT SYSUTCDATETIME(),
        updated_at              datetime2     NOT NULL CONSTRAINT DF_clp_updated DEFAULT SYSUTCDATETIME(),
        deleted_at              datetime2     NULL,
        CONSTRAINT PK_client_profiles PRIMARY KEY (id),
        CONSTRAINT UQ_client_profiles_user UNIQUE (user_id),
        CONSTRAINT UQ_client_profiles_anon UNIQUE (anon_code),
        CONSTRAINT FK_client_profiles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        -- NO ACTION (khong SET NULL): nhieu duong CASCADE vao bang "users"
        -- qua user_id/therapist_id/supervisor_id. SQL Server 1785 "may cause
        -- cycles or multiple cascade paths" — no chi nhan SET NULL/NO ACTION
        -- cho FK thuoc duong cycle. assigned_counselor_id la con tro, nen xoa
        -- counselor se bi chan thay vi tu NULL hoa — dung cho du lieu lam sang.
        CONSTRAINT FK_client_profiles_counselor FOREIGN KEY (assigned_counselor_id) REFERENCES users(id) ON DELETE NO ACTION,
        CONSTRAINT CK_client_profiles_sev CHECK (severity IS NULL OR severity IN ('minimal','mild','moderate','moderately-severe','severe'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE supervisor_profiles (
        id          nvarchar(64)   NOT NULL,
        user_id     nvarchar(64)   NOT NULL,
        title       nvarchar(255)  NULL,
        bio         nvarchar(2000) NULL,
        specialties nvarchar(max)  NULL,
        created_at  datetime2      NOT NULL CONSTRAINT DF_supprof_created DEFAULT SYSUTCDATETIME(),
        updated_at  datetime2      NOT NULL CONSTRAINT DF_supprof_updated DEFAULT SYSUTCDATETIME(),
        deleted_at  datetime2      NULL,
        CONSTRAINT PK_supervisor_profiles PRIMARY KEY (id),
        CONSTRAINT UQ_supervisor_profiles_user UNIQUE (user_id),
        CONSTRAINT FK_supervisor_profiles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE admin_profiles (
        id          nvarchar(64)   NOT NULL,
        user_id     nvarchar(64)   NOT NULL,
        department  nvarchar(255)  NULL,
        note        nvarchar(1000) NULL,
        created_at  datetime2      NOT NULL CONSTRAINT DF_ap_created DEFAULT SYSUTCDATETIME(),
        updated_at  datetime2      NOT NULL CONSTRAINT DF_ap_updated DEFAULT SYSUTCDATETIME(),
        deleted_at  datetime2      NULL,
        CONSTRAINT PK_admin_profiles PRIMARY KEY (id),
        CONSTRAINT UQ_admin_profiles_user UNIQUE (user_id),
        CONSTRAINT FK_admin_profiles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE supervisor_counselor (
        id            nvarchar(64) NOT NULL,
        supervisor_id nvarchar(64) NOT NULL,
        counselor_id  nvarchar(64) NOT NULL,
        created_at    datetime2    NOT NULL CONSTRAINT DF_sc_created DEFAULT SYSUTCDATETIME(),
        updated_at    datetime2    NOT NULL CONSTRAINT DF_sc_updated DEFAULT SYSUTCDATETIME(),
        deleted_at    datetime2    NULL,
        CONSTRAINT PK_supervisor_counselor PRIMARY KEY (id),
        CONSTRAINT UQ_supervisor_counselor UNIQUE (supervisor_id, counselor_id),
        CONSTRAINT FK_sc_supervisor FOREIGN KEY (supervisor_id) REFERENCES users(id) ON DELETE CASCADE,
        -- NO ACTION: SQL Server chi cho phep MOT duong CASCADE toi mot bang.
        -- Bang nay co ca supervisor_id va counselor_id tro vao users nen cai
        -- thu hai phai NO ACTION (loi 1785).
        CONSTRAINT FK_sc_counselor FOREIGN KEY (counselor_id) REFERENCES users(id) ON DELETE NO ACTION
      )
    `);

    await queryRunner.query(`
      CREATE TABLE counselor_approvals (
        id           nvarchar(64)   NOT NULL,
        counselor_id nvarchar(64)   NOT NULL,
        status       nvarchar(32)   NOT NULL CONSTRAINT DF_ca_status DEFAULT 'pending',
        reviewed_by  nvarchar(64)   NULL,
        reviewed_at  datetime2      NULL,
        reason       nvarchar(1000) NULL,
        created_at   datetime2      NOT NULL CONSTRAINT DF_ca_created DEFAULT SYSUTCDATETIME(),
        updated_at   datetime2      NOT NULL CONSTRAINT DF_ca_updated DEFAULT SYSUTCDATETIME(),
        deleted_at   datetime2      NULL,
        CONSTRAINT PK_counselor_approvals PRIMARY KEY (id),
        CONSTRAINT FK_ca_counselor FOREIGN KEY (counselor_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_ca_status CHECK (status IN ('pending','approved','rejected'))
      )
    `);
    await queryRunner.query(`CREATE INDEX IX_ca_status ON counselor_approvals (status)`);

    // ─── Clinical: assessment ─────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE phq9_assessments (
        id          nvarchar(64) NOT NULL,
        client_id   nvarchar(64) NOT NULL,
        score       int          NOT NULL,
        severity    nvarchar(32) NOT NULL,
        crisis      bit          NOT NULL CONSTRAINT DF_phq9_crisis DEFAULT 0,
        session_id  nvarchar(64) NULL,
        assessed_at datetime2    NOT NULL,
        assessed_by nvarchar(64) NULL,
        created_at  datetime2    NOT NULL CONSTRAINT DF_pa_created DEFAULT SYSUTCDATETIME(),
        updated_at  datetime2    NOT NULL CONSTRAINT DF_pa_updated DEFAULT SYSUTCDATETIME(),
        deleted_at  datetime2    NULL,
        CONSTRAINT PK_phq9_assessments PRIMARY KEY (id),
        CONSTRAINT FK_pa_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_phq9_score CHECK (score >= 0 AND score <= 27),
        CONSTRAINT CK_phq9_sev CHECK (severity IN ('minimal','mild','moderate','moderately-severe','severe'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_pa_client ON phq9_assessments (client_id, assessed_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE phq9_responses (
        id              nvarchar(64) NOT NULL,
        assessment_id   nvarchar(64) NOT NULL,
        question_number int          NOT NULL,
        value           int          NOT NULL,
        created_at      datetime2    NOT NULL CONSTRAINT DF_pr_created DEFAULT SYSUTCDATETIME(),
        updated_at      datetime2    NOT NULL CONSTRAINT DF_pr_updated DEFAULT SYSUTCDATETIME(),
        deleted_at      datetime2    NULL,
        CONSTRAINT PK_phq9_responses PRIMARY KEY (id),
        CONSTRAINT FK_pr_assessment FOREIGN KEY (assessment_id) REFERENCES phq9_assessments(id) ON DELETE CASCADE,
        CONSTRAINT CK_pr_qnum CHECK (question_number >= 1 AND question_number <= 9),
        CONSTRAINT CK_pr_value CHECK (value >= 0 AND value <= 3)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_pr_assessment ON phq9_responses (assessment_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE gad7_assessments (
        id          nvarchar(64) NOT NULL,
        client_id   nvarchar(64) NOT NULL,
        score       int          NOT NULL,
        severity    nvarchar(32) NOT NULL,
        session_id  nvarchar(64) NULL,
        assessed_at datetime2    NOT NULL,
        assessed_by nvarchar(64) NULL,
        created_at  datetime2    NOT NULL CONSTRAINT DF_ga_created DEFAULT SYSUTCDATETIME(),
        updated_at  datetime2    NOT NULL CONSTRAINT DF_ga_updated DEFAULT SYSUTCDATETIME(),
        deleted_at  datetime2    NULL,
        CONSTRAINT PK_gad7_assessments PRIMARY KEY (id),
        CONSTRAINT FK_ga_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_gad7_score CHECK (score >= 0 AND score <= 21)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_ga_client ON gad7_assessments (client_id, assessed_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE gad7_responses (
        id              nvarchar(64) NOT NULL,
        assessment_id   nvarchar(64) NOT NULL,
        question_number int          NOT NULL,
        value           int          NOT NULL,
        created_at      datetime2    NOT NULL CONSTRAINT DF_gr_created DEFAULT SYSUTCDATETIME(),
        updated_at      datetime2    NOT NULL CONSTRAINT DF_gr_updated DEFAULT SYSUTCDATETIME(),
        deleted_at      datetime2    NULL,
        CONSTRAINT PK_gad7_responses PRIMARY KEY (id),
        CONSTRAINT FK_gr_assessment FOREIGN KEY (assessment_id) REFERENCES gad7_assessments(id) ON DELETE CASCADE,
        CONSTRAINT CK_gr_qnum CHECK (question_number >= 1 AND question_number <= 7),
        CONSTRAINT CK_gr_value CHECK (value >= 0 AND value <= 3)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_gr_assessment ON gad7_responses (assessment_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE suicide_risk_assessments (
        id                      nvarchar(64)   NOT NULL,
        client_id               nvarchar(64)   NOT NULL,
        ideation                bit            NOT NULL CONSTRAINT DF_sra_ideation DEFAULT 0,
        reasons_for_living      bit            NOT NULL CONSTRAINT DF_sra_rfl DEFAULT 0,
        -- [intent] va [plan] la RESERVED KEYWORD cua T-SQL (loi 156).
        -- SQL Server chi chap nhan khi bo ngoac vuong. C-SSRS theo Provider
        -- Guide p.57 dung dung hai muc nay nen giu ten nguyen.
        [intent]               bit            NOT NULL CONSTRAINT DF_sra_intent DEFAULT 0,
        [plan]                 bit            NOT NULL CONSTRAINT DF_sra_plan DEFAULT 0,
        hopelessness            bit            NOT NULL CONSTRAINT DF_sra_hopeless DEFAULT 0,
        reasons_for_hopelessness nvarchar(max) NULL,
        risk_level              nvarchar(16)   NOT NULL,
        assessed_by             nvarchar(64)   NOT NULL,
        assessed_at             datetime2      NOT NULL,
        session_id              nvarchar(64)   NULL,
        notes                   nvarchar(2000) NULL,
        created_at              datetime2      NOT NULL CONSTRAINT DF_sra_created DEFAULT SYSUTCDATETIME(),
        updated_at              datetime2      NOT NULL CONSTRAINT DF_sra_updated DEFAULT SYSUTCDATETIME(),
        deleted_at              datetime2      NULL,
        CONSTRAINT PK_suicide_risk_assessments PRIMARY KEY (id),
        CONSTRAINT FK_sra_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT FK_sra_assessor FOREIGN KEY (assessed_by) REFERENCES users(id),
        CONSTRAINT CK_sra_risk CHECK (risk_level IN ('low','moderate','high'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_sra_client ON suicide_risk_assessments (client_id, assessed_at)`,
    );
    await queryRunner.query(
      `CREATE INDEX IX_sra_risk ON suicide_risk_assessments (risk_level)`,
    );

    await queryRunner.query(`
      CREATE TABLE safety_plans (
        id                 nvarchar(64)  NOT NULL,
        client_id          nvarchar(64)  NOT NULL,
        warning_signs      nvarchar(max) NULL,
        internal_coping    nvarchar(max) NULL,
        social_distractions nvarchar(max) NULL,
        support_contacts   nvarchar(max) NULL,
        professional_contacts nvarchar(max) NULL,
        lethal_means       nvarchar(max) NULL,
        reasons_to_live    nvarchar(max) NULL,
        location           nvarchar(255) NULL,
        emergency_contact  nvarchar(50)  NULL,
        completion_percent int           NOT NULL CONSTRAINT DF_sp_pct DEFAULT 0,
        is_active          bit           NOT NULL CONSTRAINT DF_sp_active DEFAULT 1,
        created_by         nvarchar(64)  NULL,
        created_at         datetime2     NOT NULL CONSTRAINT DF_sp_created DEFAULT SYSUTCDATETIME(),
        updated_at         datetime2     NOT NULL CONSTRAINT DF_sp_updated DEFAULT SYSUTCDATETIME(),
        deleted_at         datetime2     NULL,
        CONSTRAINT PK_safety_plans PRIMARY KEY (id),
        CONSTRAINT FK_sp_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_sp_pct CHECK (completion_percent >= 0 AND completion_percent <= 100)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_sp_client_active ON safety_plans (client_id, is_active)`,
    );

    // ─── Clinical: worksheets & records ──────────────────────────────
    await queryRunner.query(`
      CREATE TABLE thought_records (
        id                    nvarchar(64)   NOT NULL,
        client_id             nvarchar(64)   NOT NULL,
        kind                  nvarchar(16)   NOT NULL CONSTRAINT DF_tr_kind DEFAULT '3col',
        event                 nvarchar(2000) NULL,
        automatic_thoughts    nvarchar(4000) NULL,
        emotions              nvarchar(4000) NULL,
        mood_before           int            NULL,
        mood_after            int            NULL,
        intermediate_beliefs  nvarchar(max)  NULL,
        core_belief           nvarchar(1000) NULL,
        cognitive_distortions nvarchar(max)  NULL,
        evidence_for          nvarchar(4000) NULL,
        evidence_against      nvarchar(4000) NULL,
        balanced_thoughts     nvarchar(4000) NULL,
        session_id            nvarchar(64)   NULL,
        created_by            nvarchar(64)   NULL,
        created_at            datetime2      NOT NULL CONSTRAINT DF_tr_created DEFAULT SYSUTCDATETIME(),
        updated_at            datetime2      NOT NULL CONSTRAINT DF_tr_updated DEFAULT SYSUTCDATETIME(),
        deleted_at            datetime2      NULL,
        CONSTRAINT PK_thought_records PRIMARY KEY (id),
        CONSTRAINT FK_tr_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_tr_kind CHECK (kind IN ('3col','7col')),
        CONSTRAINT CK_tr_mood CHECK ((mood_before IS NULL OR (mood_before >= 0 AND mood_before <= 100)) AND (mood_after IS NULL OR (mood_after >= 0 AND mood_after <= 100)))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_tr_client ON thought_records (client_id, created_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE abc_records (
        id                      nvarchar(64)   NOT NULL,
        client_id               nvarchar(64)   NOT NULL,
        activating_event        nvarchar(2000) NULL,
        thoughts                nvarchar(4000) NULL,
        consequences_emotions   nvarchar(max)  NULL,
        consequences_behaviors  nvarchar(max)  NULL,
        consequences_physical   nvarchar(max)  NULL,
        d_alternative_emotions  nvarchar(max)  NULL,
        d_alternative_behaviors nvarchar(max)  NULL,
        reasoning_direction     nvarchar(2000) NULL,
        task_type               nvarchar(16)   NOT NULL CONSTRAINT DF_abc_task DEFAULT 'original',
        session_id              nvarchar(64)   NULL,
        created_by              nvarchar(64)   NULL,
        created_at              datetime2      NOT NULL CONSTRAINT DF_abc_created DEFAULT SYSUTCDATETIME(),
        updated_at              datetime2      NOT NULL CONSTRAINT DF_abc_updated DEFAULT SYSUTCDATETIME(),
        deleted_at              datetime2      NULL,
        CONSTRAINT PK_abc_records PRIMARY KEY (id),
        CONSTRAINT FK_abc_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_abc_task CHECK (task_type IN ('original','variation'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_abc_client ON abc_records (client_id, created_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE behavioral_activations (
        id            nvarchar(64)   NOT NULL,
        client_id     nvarchar(64)   NOT NULL,
        activity      nvarchar(1000) NOT NULL,
        mastery       int            NOT NULL CONSTRAINT DF_ba_mastery DEFAULT 0,
        pleasure      int            NOT NULL CONSTRAINT DF_ba_pleasure DEFAULT 0,
        scheduled_for datetime2      NULL,
        completed_at  datetime2      NULL,
        is_completed  bit            NOT NULL CONSTRAINT DF_ba_done DEFAULT 0,
        session_id    nvarchar(64)   NULL,
        note          nvarchar(1000) NULL,
        created_at    datetime2      NOT NULL CONSTRAINT DF_ba_created DEFAULT SYSUTCDATETIME(),
        updated_at    datetime2      NOT NULL CONSTRAINT DF_ba_updated DEFAULT SYSUTCDATETIME(),
        deleted_at    datetime2      NULL,
        CONSTRAINT PK_behavioral_activations PRIMARY KEY (id),
        CONSTRAINT FK_ba_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_ba_scale CHECK (mastery >= 0 AND mastery <= 10 AND pleasure >= 0 AND pleasure <= 10)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_ba_client ON behavioral_activations (client_id, scheduled_for)`,
    );

    await queryRunner.query(`
      CREATE TABLE mood_logs (
        id         nvarchar(64)  NOT NULL,
        client_id  nvarchar(64)  NOT NULL,
        logged_on  date          NOT NULL,
        mood       int           NOT NULL,
        energy     int           NULL,
        anxiety    int           NULL,
        sleep      int           NULL,
        note       nvarchar(2000) NULL,
        created_at datetime2     NOT NULL CONSTRAINT DF_ml_created DEFAULT SYSUTCDATETIME(),
        updated_at datetime2     NOT NULL CONSTRAINT DF_ml_updated DEFAULT SYSUTCDATETIME(),
        deleted_at datetime2     NULL,
        CONSTRAINT PK_mood_logs PRIMARY KEY (id),
        CONSTRAINT FK_ml_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_ml_scale CHECK (mood >= 0 AND mood <= 10)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_ml_client ON mood_logs (client_id, logged_on)`,
    );

    await queryRunner.query(`
      CREATE TABLE problem_solving_records (
        id                   nvarchar(64)   NOT NULL,
        client_id            nvarchar(64)   NOT NULL,
        solved_step          nvarchar(1)    NOT NULL CONSTRAINT DF_psr_step DEFAULT 'S',
        situation            nvarchar(2000) NULL,
        options_considered   nvarchar(max)  NULL,
        chosen_solution      nvarchar(2000) NULL,
        implementation_status nvarchar(20)  NOT NULL CONSTRAINT DF_psr_status DEFAULT 'pending',
        implementation_note  nvarchar(2000) NULL,
        session_id           nvarchar(64)   NULL,
        created_at           datetime2      NOT NULL CONSTRAINT DF_psr_created DEFAULT SYSUTCDATETIME(),
        updated_at           datetime2      NOT NULL CONSTRAINT DF_psr_updated DEFAULT SYSUTCDATETIME(),
        deleted_at           datetime2      NULL,
        CONSTRAINT PK_problem_solving_records PRIMARY KEY (id),
        CONSTRAINT FK_psr_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_psr_step CHECK (solved_step IN ('S','O','L','V','E','D')),
        -- He gia tri chuan la underscore, dung chung cho ca therapy_sessions,
        -- quiz_assignments, exercises.
        CONSTRAINT CK_psr_status CHECK (implementation_status IN ('pending','in_progress','done'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_psr_client ON problem_solving_records (client_id, created_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE exposure_hierarchies (
        id               nvarchar(64)   NOT NULL,
        client_id        nvarchar(64)   NOT NULL,
        site             nvarchar(500)  NULL,
        situational_type nvarchar(16)   NOT NULL CONSTRAINT DF_eh_type DEFAULT 'in-vivo',
        suds_before      int            NOT NULL CONSTRAINT DF_eh_suds DEFAULT 50,
        suds_after       int            NULL,
        suds_peak        int            NULL,
        safety_behaviors nvarchar(max)  NULL,
        exercise_date    datetime2      NULL,
        note             nvarchar(2000) NULL,
        is_completed     bit            NOT NULL CONSTRAINT DF_eh_done DEFAULT 0,
        created_at       datetime2      NOT NULL CONSTRAINT DF_eh_created DEFAULT SYSUTCDATETIME(),
        updated_at       datetime2      NOT NULL CONSTRAINT DF_eh_updated DEFAULT SYSUTCDATETIME(),
        deleted_at       datetime2      NULL,
        CONSTRAINT PK_exposure_hierarchies PRIMARY KEY (id),
        CONSTRAINT FK_eh_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_eh_type CHECK (situational_type IN ('in-vivo','imaginal','interoceptive')),
        CONSTRAINT CK_eh_suds CHECK (suds_before >= 0 AND suds_before <= 100)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_eh_client ON exposure_hierarchies (client_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE relaxation_practice_logs (
        id                nvarchar(64)   NOT NULL,
        client_id         nvarchar(64)   NOT NULL,
        technique         nvarchar(32)   NOT NULL,
        duration_min      int            NOT NULL CONSTRAINT DF_rpl_dur DEFAULT 10,
        practiced_at      datetime2      NOT NULL,
        self_rated_relief int            NULL,
        note              nvarchar(2000) NULL,
        created_at        datetime2      NOT NULL CONSTRAINT DF_rpl_created DEFAULT SYSUTCDATETIME(),
        updated_at        datetime2      NOT NULL CONSTRAINT DF_rpl_updated DEFAULT SYSUTCDATETIME(),
        deleted_at        datetime2      NULL,
        CONSTRAINT PK_relaxation_practice_logs PRIMARY KEY (id),
        CONSTRAINT FK_rpl_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_rpl_tech CHECK (technique IN ('pmr','deep-breathing','imagery'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_rpl_client ON relaxation_practice_logs (client_id, practiced_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE maintenance_plans (
        id                    nvarchar(64)  NOT NULL,
        client_id             nvarchar(64)  NOT NULL,
        relapse_prevention    nvarchar(max) NULL,
        follow_up_intervals   nvarchar(max) NULL,
        self_management       nvarchar(max) NULL,
        end_date              date         NULL,
        total_active_sessions int           NOT NULL CONSTRAINT DF_mp_total DEFAULT 0,
        created_by            nvarchar(64)  NULL,
        created_at            datetime2     NOT NULL CONSTRAINT DF_mp_created DEFAULT SYSUTCDATETIME(),
        updated_at            datetime2     NOT NULL CONSTRAINT DF_mp_updated DEFAULT SYSUTCDATETIME(),
        deleted_at            datetime2     NULL,
        CONSTRAINT PK_maintenance_plans PRIMARY KEY (id),
        CONSTRAINT FK_mp_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX IX_mp_client ON maintenance_plans (client_id)`);

    await queryRunner.query(`
      CREATE TABLE case_conceptualizations (
        id                      nvarchar(64)   NOT NULL,
        client_id               nvarchar(64)   NOT NULL,
        counselor_id            nvarchar(64)   NOT NULL,
        session_id              nvarchar(64)   NULL,
        early_experiences       nvarchar(4000) NULL,
        environmental_stressors nvarchar(max)  NULL,
        core_beliefs            nvarchar(max)  NULL,
        automatic_thoughts      nvarchar(max)  NULL,
        physical_symptoms       nvarchar(max)  NULL,
        behavior                nvarchar(max)  NULL,
        feelings_emotions       nvarchar(max)  NULL,
        situation               nvarchar(4000) NULL,
        hypothesis              nvarchar(4000) NULL,
        treatment_plan          nvarchar(max)  NULL,
        cultural_fit            nvarchar(4000) NULL,
        created_at              datetime2      NOT NULL CONSTRAINT DF_cc_created DEFAULT SYSUTCDATETIME(),
        updated_at              datetime2      NOT NULL CONSTRAINT DF_cc_updated DEFAULT SYSUTCDATETIME(),
        deleted_at              datetime2      NULL,
        CONSTRAINT PK_case_conceptualizations PRIMARY KEY (id),
        CONSTRAINT FK_cc_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT FK_cc_counselor FOREIGN KEY (counselor_id) REFERENCES users(id)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_cc_client ON case_conceptualizations (client_id, created_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE problem_lists (
        id          nvarchar(64)   NOT NULL,
        client_id   nvarchar(64)   NOT NULL,
        session_id  nvarchar(64)   NULL,
        item        nvarchar(1000) NOT NULL,
        priority    int            NOT NULL CONSTRAINT DF_pl_priority DEFAULT 3,
        status      nvarchar(20)   NOT NULL CONSTRAINT DF_pl_status DEFAULT 'open',
        goal_linked nvarchar(1000) NULL,
        created_by  nvarchar(64)   NULL,
        created_at  datetime2      NOT NULL CONSTRAINT DF_pl_created DEFAULT SYSUTCDATETIME(),
        updated_at  datetime2      NOT NULL CONSTRAINT DF_pl_updated DEFAULT SYSUTCDATETIME(),
        deleted_at  datetime2      NULL,
        CONSTRAINT PK_problem_lists PRIMARY KEY (id),
        CONSTRAINT FK_pl_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_pl_status CHECK (status IN ('open','addressed','resolved'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_pl_client_status ON problem_lists (client_id, status)`,
    );

    // ─── Treatment ────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE treatment_curricula (
        id                     nvarchar(64)   NOT NULL,
        title                  nvarchar(500)  NOT NULL,
        short_title            nvarchar(255)  NULL,
        summary                nvarchar(4000) NULL,
        target_specialty       nvarchar(max)  NULL,
        min_severity           nvarchar(32)   NOT NULL CONSTRAINT DF_tc_min DEFAULT 'mild',
        max_severity           nvarchar(32)   NOT NULL CONSTRAINT DF_tc_max DEFAULT 'severe',
        population_suitability nvarchar(max)  NULL,
        session_count          int            NOT NULL CONSTRAINT DF_tc_count DEFAULT 1,
        session_duration_min   int            NOT NULL CONSTRAINT DF_tc_dur DEFAULT 50,
        format                 nvarchar(32)   NOT NULL CONSTRAINT DF_tc_format DEFAULT 'video',
        techniques             nvarchar(max)  NULL,
        source                 nvarchar(500)  NULL,
        template_id            nvarchar(64)   NULL,
        author_counselor_id    nvarchar(64)   NULL,
        created_at             datetime2      NOT NULL CONSTRAINT DF_tc_created DEFAULT SYSUTCDATETIME(),
        updated_at             datetime2      NOT NULL CONSTRAINT DF_tc_updated DEFAULT SYSUTCDATETIME(),
        deleted_at             datetime2      NULL,
        CONSTRAINT PK_treatment_curricula PRIMARY KEY (id),
        CONSTRAINT FK_tc_author FOREIGN KEY (author_counselor_id) REFERENCES users(id) ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE TABLE curriculum_sessions (
        id            nvarchar(64)   NOT NULL,
        curriculum_id nvarchar(64)   NOT NULL,
        number        int            NOT NULL,
        title         nvarchar(500)  NOT NULL,
        duration_min  int            NULL,
        objectives    nvarchar(max)  NULL,
        agenda        nvarchar(max)  NULL,
        created_at    datetime2      NOT NULL CONSTRAINT DF_cs_created DEFAULT SYSUTCDATETIME(),
        updated_at    datetime2      NOT NULL CONSTRAINT DF_cs_updated DEFAULT SYSUTCDATETIME(),
        deleted_at    datetime2      NULL,
        CONSTRAINT PK_curriculum_sessions PRIMARY KEY (id),
        CONSTRAINT FK_cs_curriculum FOREIGN KEY (curriculum_id) REFERENCES treatment_curricula(id) ON DELETE CASCADE,
        CONSTRAINT UQ_cs_number UNIQUE (curriculum_id, number)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE curriculum_templates (
        id                     nvarchar(64)   NOT NULL,
        name                   nvarchar(255)  NOT NULL,
        short_title            nvarchar(255)  NULL,
        description            nvarchar(4000) NULL,
        session_count          int            NOT NULL CONSTRAINT DF_ct_count DEFAULT 1,
        session_duration_min   int            NOT NULL CONSTRAINT DF_ct_dur DEFAULT 50,
        min_severity           nvarchar(32)   NOT NULL CONSTRAINT DF_ct_min DEFAULT 'mild',
        max_severity           nvarchar(32)   NOT NULL CONSTRAINT DF_ct_max DEFAULT 'severe',
        target_specialty       nvarchar(max)  NULL,
        population_suitability nvarchar(max)  NULL,
        techniques             nvarchar(max)  NULL,
        source                 nvarchar(500)  NULL,
        sessions               nvarchar(max)  NULL,
        created_at             datetime2      NOT NULL CONSTRAINT DF_ct_created DEFAULT SYSUTCDATETIME(),
        updated_at             datetime2      NOT NULL CONSTRAINT DF_ct_updated DEFAULT SYSUTCDATETIME(),
        deleted_at             datetime2      NULL,
        CONSTRAINT PK_curriculum_templates PRIMARY KEY (id)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE enrollments (
        id            nvarchar(64) NOT NULL,
        client_id     nvarchar(64) NOT NULL,
        curriculum_id nvarchar(64) NOT NULL,
        counselor_id  nvarchar(64) NULL,
        status        nvarchar(20) NOT NULL CONSTRAINT DF_en_status DEFAULT 'active',
        progress      int          NOT NULL CONSTRAINT DF_en_progress DEFAULT 0,
        started_at    datetime2    NULL,
        created_at    datetime2    NOT NULL CONSTRAINT DF_en_created DEFAULT SYSUTCDATETIME(),
        updated_at    datetime2    NOT NULL CONSTRAINT DF_en_updated DEFAULT SYSUTCDATETIME(),
        deleted_at    datetime2    NULL,
        CONSTRAINT PK_enrollments PRIMARY KEY (id),
        CONSTRAINT FK_en_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        -- NO ACTION: SQL Server chi cho phep MOT duong CASCADE toi cung
        -- mot bang (loi 1785). enrollments.client_id va
        -- enrollments.curriculum_id deu tro ve bang da co duong cascade khac.
        CONSTRAINT FK_en_curriculum FOREIGN KEY (curriculum_id) REFERENCES treatment_curricula(id) ON DELETE NO ACTION,
        CONSTRAINT CK_en_progress CHECK (progress >= 0 AND progress <= 100),
        CONSTRAINT CK_en_status CHECK (status IN ('active','completed','paused','dropped'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_en_client ON enrollments (client_id, curriculum_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE recurring_rules (
        id          nvarchar(64) NOT NULL,
        frequency   nvarchar(20) NOT NULL CONSTRAINT DF_rr_freq DEFAULT 'weekly',
        interval    int          NOT NULL CONSTRAINT DF_rr_int DEFAULT 1,
        by_day      nvarchar(max) NULL,
        time_of_day nvarchar(5)  NULL,
        start_date  date         NULL,
        end_date    date         NULL,
        count       int          NULL,
        exceptions  nvarchar(max) NULL,
        created_at  datetime2    NOT NULL CONSTRAINT DF_rr_created DEFAULT SYSUTCDATETIME(),
        updated_at  datetime2    NOT NULL CONSTRAINT DF_rr_updated DEFAULT SYSUTCDATETIME(),
        deleted_at  datetime2    NULL,
        CONSTRAINT PK_recurring_rules PRIMARY KEY (id),
        CONSTRAINT CK_rr_freq CHECK (frequency IN ('daily','weekly','monthly'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE therapy_sessions (
        id                 nvarchar(64)   NOT NULL,
        client_id          nvarchar(64)   NULL,
        client_name        nvarchar(255)  NULL,
        counselor_id       nvarchar(64)   NULL,
        course_id          nvarchar(64)   NULL,
        session_number     int            NULL,
        title              nvarchar(500)  NULL,
        scheduled_at       datetime2      NULL,
        duration_min       int            NOT NULL CONSTRAINT DF_ts_dur DEFAULT 50,
        status             nvarchar(20)   NOT NULL CONSTRAINT DF_ts_status DEFAULT 'scheduled',
        type               nvarchar(20)   NOT NULL CONSTRAINT DF_ts_type DEFAULT 'video',
        video_url          nvarchar(500)  NULL,
        notes              nvarchar(4000) NULL,
        recurring_rule_id  nvarchar(64)   NULL,
        created_at         datetime2      NOT NULL CONSTRAINT DF_ts_created DEFAULT SYSUTCDATETIME(),
        updated_at         datetime2      NOT NULL CONSTRAINT DF_ts_updated DEFAULT SYSUTCDATETIME(),
        deleted_at         datetime2      NULL,
        CONSTRAINT PK_therapy_sessions PRIMARY KEY (id),
        CONSTRAINT FK_ts_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        -- NO ACTION: client_id (CASCADE) + counselor_id deu tro vao users.
        -- SQL Server chi cho phep MOT duong cascade toi mot bang (loi 1785),
        -- va NO ACTION la gia tri duy nhat duoc phep tren duong cycle.
        CONSTRAINT FK_ts_counselor FOREIGN KEY (counselor_id) REFERENCES users(id) ON DELETE NO ACTION,
        CONSTRAINT FK_ts_recurring FOREIGN KEY (recurring_rule_id) REFERENCES recurring_rules(id) ON DELETE SET NULL,
        -- 'in_progress' = buoi dang dien ra. Can khac 'scheduled' (chua bat dau)
        -- va 'completed' (da xong).
        CONSTRAINT CK_ts_status CHECK (status IN ('scheduled','in_progress','completed','cancelled','no-show'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_ts_client ON therapy_sessions (client_id, scheduled_at)`,
    );
    await queryRunner.query(
      `CREATE INDEX IX_ts_counselor ON therapy_sessions (counselor_id, scheduled_at)`,
    );

    // ─── Content & Ops ────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE handout_definitions (
        id          nvarchar(64)   NOT NULL,
        title       nvarchar(500)  NOT NULL,
        category    nvarchar(100)  NOT NULL CONSTRAINT DF_hd_cat DEFAULT 'general',
        duration    nvarchar(100)  NULL,
        source      nvarchar(500)  NULL,
        description nvarchar(2000) NULL,
        fields      nvarchar(max)  NULL,
        created_at  datetime2      NOT NULL CONSTRAINT DF_hd_created DEFAULT SYSUTCDATETIME(),
        updated_at  datetime2      NOT NULL CONSTRAINT DF_hd_updated DEFAULT SYSUTCDATETIME(),
        deleted_at  datetime2      NULL,
        CONSTRAINT PK_handout_definitions PRIMARY KEY (id)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_hd_category ON handout_definitions (category)`,
    );

    await queryRunner.query(`
      CREATE TABLE handout_submissions (
        id            nvarchar(64)  NOT NULL,
        client_id     nvarchar(64)  NOT NULL,
        handout_id    nvarchar(64)  NOT NULL,
        session_id    nvarchar(64)  NULL,
        -- [values] la RESERVED KEYWORD cua T-SQL (loi 156). Noi dung
        -- bai tap da nop luu dang JSON nen ten cot giu nguyen.
        [values]       nvarchar(max) NULL,
        status        nvarchar(20)  NOT NULL CONSTRAINT DF_hs_status DEFAULT 'draft',
        reviewed_by   nvarchar(64)  NULL,
        feedback      nvarchar(2000) NULL,
        created_at    datetime2     NOT NULL CONSTRAINT DF_hs_created DEFAULT SYSUTCDATETIME(),
        updated_at    datetime2     NOT NULL CONSTRAINT DF_hs_updated DEFAULT SYSUTCDATETIME(),
        deleted_at    datetime2     NULL,
        CONSTRAINT PK_handout_submissions PRIMARY KEY (id),
        CONSTRAINT FK_hs_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT FK_hs_handout FOREIGN KEY (handout_id) REFERENCES handout_definitions(id) ON DELETE CASCADE,
        CONSTRAINT CK_hs_status CHECK (status IN ('draft','submitted','reviewed'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_hs_client ON handout_submissions (client_id, handout_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE exercises (
        id             nvarchar(64)   NOT NULL,
        client_id      nvarchar(64)   NOT NULL,
        counselor_id   nvarchar(64)   NULL,
        title          nvarchar(500)  NOT NULL,
        description    nvarchar(2000) NULL,
        due_date       date           NULL,
        session_id     nvarchar(64)   NULL,
        status         nvarchar(20)   NOT NULL CONSTRAINT DF_ex_status DEFAULT 'assigned',
        submitted_at   datetime2      NULL,
        answer         nvarchar(max)  NULL,
        grade_score    int            NULL,
        grade_feedback nvarchar(2000) NULL,
        graded_by      nvarchar(64)   NULL,
        created_at     datetime2      NOT NULL CONSTRAINT DF_ex_created DEFAULT SYSUTCDATETIME(),
        updated_at     datetime2      NOT NULL CONSTRAINT DF_ex_updated DEFAULT SYSUTCDATETIME(),
        deleted_at     datetime2      NULL,
        CONSTRAINT PK_exercises PRIMARY KEY (id),
        CONSTRAINT FK_ex_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        -- 'in_progress' = bai dang lam, chua nop. Khop FE (ClientExercisesPage.jsx).
        CONSTRAINT CK_ex_status CHECK (status IN ('assigned','in_progress','submitted','graded'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_ex_client ON exercises (client_id, status)`,
    );

    await queryRunner.query(`
      CREATE TABLE quizzes (
        id            nvarchar(64)   NOT NULL,
        title         nvarchar(500)  NOT NULL,
        description   nvarchar(2000) NULL,
        passing_score int            NOT NULL CONSTRAINT DF_qz_pass DEFAULT 70,
        show_feedback nvarchar(20)   NOT NULL CONSTRAINT DF_qz_fb DEFAULT 'after-submit',
        created_at    datetime2      NOT NULL CONSTRAINT DF_qz_created DEFAULT SYSUTCDATETIME(),
        updated_at    datetime2      NOT NULL CONSTRAINT DF_qz_updated DEFAULT SYSUTCDATETIME(),
        deleted_at    datetime2      NULL,
        CONSTRAINT PK_quizzes PRIMARY KEY (id),
        CONSTRAINT CK_qz_pass CHECK (passing_score >= 0 AND passing_score <= 100)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE quiz_questions (
        id          nvarchar(64)   NOT NULL,
        quiz_id     nvarchar(64)   NOT NULL,
        type        nvarchar(16)   NOT NULL,
        prompt      nvarchar(2000) NOT NULL,
        points      int            NOT NULL CONSTRAINT DF_qqp_points DEFAULT 1,
        explanation nvarchar(4000) NULL,
        topic       nvarchar(100)  NULL,
        scope       nvarchar(64)   NOT NULL CONSTRAINT DF_qqp_scope DEFAULT 'global',
        payload     nvarchar(max)  NULL,
        created_by  nvarchar(64)   NULL,
        created_at  datetime2      NOT NULL CONSTRAINT DF_qqp_created DEFAULT SYSUTCDATETIME(),
        updated_at  datetime2      NOT NULL CONSTRAINT DF_qqp_updated DEFAULT SYSUTCDATETIME(),
        deleted_at  datetime2      NULL,
        CONSTRAINT PK_quiz_questions PRIMARY KEY (id),
        CONSTRAINT FK_qqp_quiz FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE,
        CONSTRAINT CK_qqp_type CHECK (type IN ('mcq','multi','truefalse','matching','fillblank','ordering','wordbank','flashcard','hotspot','likert','audio','video','memory','wheel'))
      )
    `);
    await queryRunner.query(`CREATE INDEX IX_qqp_quiz ON quiz_questions (quiz_id)`);
    await queryRunner.query(`CREATE INDEX IX_qqp_type ON quiz_questions (type)`);

    await queryRunner.query(`
      CREATE TABLE quiz_assignments (
        id           nvarchar(64)   NOT NULL,
        therapist_id nvarchar(64)   NULL,
        client_id    nvarchar(64)   NOT NULL,
        client_name  nvarchar(255)  NULL,
        course_id    nvarchar(64)   NULL,
        session_id   int            NULL,
        quiz_id      nvarchar(64)   NOT NULL,
        due_date     datetime2      NULL,
        status       nvarchar(20)   NOT NULL CONSTRAINT DF_qa_status DEFAULT 'assigned',
        score        int            NULL,
        max_score    int            NULL,
        completed_at datetime2      NULL,
        created_at   datetime2      NOT NULL CONSTRAINT DF_qa_created DEFAULT SYSUTCDATETIME(),
        updated_at   datetime2      NOT NULL CONSTRAINT DF_qa_updated DEFAULT SYSUTCDATETIME(),
        deleted_at   datetime2      NULL,
        CONSTRAINT PK_quiz_assignments PRIMARY KEY (id),
        CONSTRAINT FK_qa_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT FK_qa_quiz FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE,
        CONSTRAINT CK_qa_status CHECK (status IN ('assigned','in_progress','completed'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_qa_client ON quiz_assignments (client_id, status)`,
    );

    await queryRunner.query(`
      CREATE TABLE quiz_attempts (
        id            nvarchar(64)  NOT NULL,
        assignment_id nvarchar(64)  NOT NULL,
        started_at    datetime2     NULL,
        submitted_at  datetime2     NULL,
        score         int           NULL,
        max_score     int           NULL,
        passed        bit           NOT NULL CONSTRAINT DF_qat_passed DEFAULT 0,
        responses     nvarchar(max) NULL,
        created_at    datetime2     NOT NULL CONSTRAINT DF_qat_created DEFAULT SYSUTCDATETIME(),
        updated_at    datetime2     NOT NULL CONSTRAINT DF_qat_updated DEFAULT SYSUTCDATETIME(),
        deleted_at    datetime2     NULL,
        CONSTRAINT PK_quiz_attempts PRIMARY KEY (id),
        CONSTRAINT FK_qat_assignment FOREIGN KEY (assignment_id) REFERENCES quiz_assignments(id) ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_qat_assignment ON quiz_attempts (assignment_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE articles (
        id         nvarchar(64)    NOT NULL,
        category   nvarchar(100)   NOT NULL CONSTRAINT DF_art_cat DEFAULT 'Tong quat',
        title      nvarchar(500)   NOT NULL,
        excerpt    nvarchar(2000)  NULL,
        author     nvarchar(255)   NULL,
        read_time  int             NOT NULL CONSTRAINT DF_art_read DEFAULT 5,
        ts         bigint          NULL,
        published  bit             NOT NULL CONSTRAINT DF_art_pub DEFAULT 1,
        image      nvarchar(500)   NULL,
        body       nvarchar(max)   NULL,
        slug       nvarchar(300)   NULL,
        created_at datetime2       NOT NULL CONSTRAINT DF_art_created DEFAULT SYSUTCDATETIME(),
        updated_at datetime2       NOT NULL CONSTRAINT DF_art_updated DEFAULT SYSUTCDATETIME(),
        deleted_at datetime2       NULL,
        CONSTRAINT PK_articles PRIMARY KEY (id)
      )
    `);
    await queryRunner.query(`CREATE INDEX IX_art_category ON articles (category)`);

    await queryRunner.query(`
      CREATE TABLE crisis_resources (
        id          nvarchar(64)   NOT NULL,
        name        nvarchar(255)  NOT NULL,
        phone       nvarchar(100)  NOT NULL,
        availability nvarchar(100) NULL,
        languages   nvarchar(max)  NULL,
        region      nvarchar(100)  NULL,
        type        nvarchar(32)   NOT NULL CONSTRAINT DF_cr_type DEFAULT 'crisis',
        description nvarchar(2000) NULL,
        created_at  datetime2      NOT NULL CONSTRAINT DF_cr_created DEFAULT SYSUTCDATETIME(),
        updated_at  datetime2      NOT NULL CONSTRAINT DF_cr_updated DEFAULT SYSUTCDATETIME(),
        deleted_at  datetime2      NULL,
        CONSTRAINT PK_crisis_resources PRIMARY KEY (id),
        CONSTRAINT CK_cr_type CHECK (type IN ('crisis','emergency','psychological','facility','text'))
      )
    `);
    await queryRunner.query(`CREATE INDEX IX_cr_type ON crisis_resources (type)`);

    await queryRunner.query(`
      CREATE TABLE alerts (
        id               nvarchar(64)   NOT NULL,
        client_id        nvarchar(64)   NULL,
        counselor_id     nvarchar(64)   NULL,
        severity         nvarchar(16)   NOT NULL CONSTRAINT DF_al_sev DEFAULT 'medium',
        type             nvarchar(32)   NOT NULL CONSTRAINT DF_al_type DEFAULT 'crisis',
        title            nvarchar(500)  NOT NULL,
        description      nvarchar(2000) NULL,
        triggered_at     datetime2      NULL,
        status           nvarchar(20)   NOT NULL CONSTRAINT DF_al_status DEFAULT 'pending',
        assigned_to      nvarchar(64)   NULL,
        resolution_notes nvarchar(2000) NULL,
        resolved_at      datetime2      NULL,
        created_at       datetime2      NOT NULL CONSTRAINT DF_al_created DEFAULT SYSUTCDATETIME(),
        updated_at       datetime2      NOT NULL CONSTRAINT DF_al_updated DEFAULT SYSUTCDATETIME(),
        deleted_at       datetime2      NULL,
        CONSTRAINT PK_alerts PRIMARY KEY (id),
        CONSTRAINT FK_al_client FOREIGN KEY (client_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT CK_al_sev CHECK (severity IN ('low','medium','high')),
        CONSTRAINT CK_al_status CHECK (status IN ('pending','acknowledged','resolved','dismissed'))
      )
    `);
    await queryRunner.query(`CREATE INDEX IX_al_status_sev ON alerts (status, severity)`);
    await queryRunner.query(`CREATE INDEX IX_al_client ON alerts (client_id)`);

    await queryRunner.query(`
      CREATE TABLE courses (
        id            nvarchar(64)   NOT NULL,
        title         nvarchar(500)  NOT NULL,
        subtitle      nvarchar(500)  NULL,
        image         nvarchar(500)  NULL,
        price         int            NOT NULL CONSTRAINT DF_c_price DEFAULT 0,
        price_label   nvarchar(100)  NULL,
        original_price nvarchar(100) NULL,
        category      nvarchar(100)  NULL,
        level         nvarchar(100)  NULL,
        description   nvarchar(4000) NULL,
        outcomes      nvarchar(max)  NULL,
        duration      nvarchar(100)  NULL,
        sessions      int            NULL,
        certificate   bit            NOT NULL CONSTRAINT DF_c_cert DEFAULT 0,
        featured      bit            NOT NULL CONSTRAINT DF_c_feat DEFAULT 0,
        counselor_id  nvarchar(64)   NULL,
        created_at    datetime2      NOT NULL CONSTRAINT DF_c_created DEFAULT SYSUTCDATETIME(),
        updated_at    datetime2      NOT NULL CONSTRAINT DF_c_updated DEFAULT SYSUTCDATETIME(),
        deleted_at    datetime2      NULL,
        CONSTRAINT PK_courses PRIMARY KEY (id)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE platform_stats (
        id         nvarchar(64)  NOT NULL,
        -- [key] la RESERVED KEYWORD cua T-SQL (loi 156). Ten entity giu
        -- nguyen "key" de khop frontend.
        [key]      nvarchar(64)  NOT NULL,
        value      int           NOT NULL CONSTRAINT DF_ps_value DEFAULT 0,
        suffix     nvarchar(20)  NULL,
        label      nvarchar(255) NOT NULL,
        source     nvarchar(255) NULL,
        icon       nvarchar(100) NULL,
        created_at datetime2     NOT NULL CONSTRAINT DF_ps_created DEFAULT SYSUTCDATETIME(),
        updated_at datetime2     NOT NULL CONSTRAINT DF_ps_updated DEFAULT SYSUTCDATETIME(),
        deleted_at datetime2     NULL,
        CONSTRAINT PK_platform_stats PRIMARY KEY (id),
        CONSTRAINT UQ_platform_stats_key UNIQUE ([key])
      )
    `);

    await queryRunner.query(`
      CREATE TABLE testimonials (
        id         nvarchar(64)   NOT NULL,
        name       nvarchar(255)  NOT NULL,
        role       nvarchar(255)  NULL,
        content    nvarchar(4000) NULL,
        rating     int            NOT NULL CONSTRAINT DF_tst_rating DEFAULT 5,
        avatar     nvarchar(500)  NULL,
        created_at datetime2      NOT NULL CONSTRAINT DF_tst_created DEFAULT SYSUTCDATETIME(),
        updated_at datetime2      NOT NULL CONSTRAINT DF_tst_updated DEFAULT SYSUTCDATETIME(),
        deleted_at datetime2      NULL,
        CONSTRAINT PK_testimonials PRIMARY KEY (id)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE faq (
        id         nvarchar(64)   NOT NULL,
        question   nvarchar(500)  NOT NULL,
        answer     nvarchar(4000) NOT NULL,
        position   int            NOT NULL CONSTRAINT DF_faq_pos DEFAULT 0,
        created_at datetime2      NOT NULL CONSTRAINT DF_faq_created DEFAULT SYSUTCDATETIME(),
        updated_at datetime2      NOT NULL CONSTRAINT DF_faq_updated DEFAULT SYSUTCDATETIME(),
        deleted_at datetime2      NULL,
        CONSTRAINT PK_faq PRIMARY KEY (id)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE partners (
        id         nvarchar(64)  NOT NULL,
        name       nvarchar(255) NOT NULL,
        logo       nvarchar(500) NULL,
        url        nvarchar(500) NULL,
        created_at datetime2     NOT NULL CONSTRAINT DF_pt_created DEFAULT SYSUTCDATETIME(),
        updated_at datetime2     NOT NULL CONSTRAINT DF_pt_updated DEFAULT SYSUTCDATETIME(),
        deleted_at datetime2     NULL,
        CONSTRAINT PK_partners PRIMARY KEY (id)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE how_it_works (
        id          nvarchar(64)   NOT NULL,
        position    int            NOT NULL CONSTRAINT DF_hiw_pos DEFAULT 0,
        title       nvarchar(500)  NOT NULL,
        description nvarchar(4000) NULL,
        icon        nvarchar(100)  NULL,
        created_at  datetime2      NOT NULL CONSTRAINT DF_hiw_created DEFAULT SYSUTCDATETIME(),
        updated_at  datetime2      NOT NULL CONSTRAINT DF_hiw_updated DEFAULT SYSUTCDATETIME(),
        deleted_at  datetime2      NULL,
        CONSTRAINT PK_how_it_works PRIMARY KEY (id)
      )
    `);

    // ─── Audit ────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE audit_logs (
        id         nvarchar(64)  NOT NULL,
        actor_id   nvarchar(64)  NULL,
        action     nvarchar(64)  NOT NULL,
        entity     nvarchar(64)  NOT NULL,
        entity_id  nvarchar(64)  NOT NULL,
        metadata   nvarchar(max) NULL,
        ip_address nvarchar(64)  NULL,
        user_agent nvarchar(500) NULL,
        created_at datetime2     NOT NULL CONSTRAINT DF_alog_created DEFAULT SYSUTCDATETIME(),
        updated_at datetime2     NOT NULL CONSTRAINT DF_alog_updated DEFAULT SYSUTCDATETIME(),
        deleted_at datetime2     NULL,
        CONSTRAINT PK_audit_logs PRIMARY KEY (id)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IX_audit_entity ON audit_logs (entity, entity_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX IX_audit_actor ON audit_logs (actor_id, created_at)`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Drop theo thu tu nguoc lai de FK khong chan.
    const tables = [
      'audit_logs',
      'how_it_works',
      'partners',
      'faq',
      'testimonials',
      'platform_stats',
      'courses',
      'alerts',
      'crisis_resources',
      'articles',
      'quiz_attempts',
      'quiz_assignments',
      'quiz_questions',
      'quizzes',
      'exercises',
      'handout_submissions',
      'handout_definitions',
      'therapy_sessions',
      'recurring_rules',
      'enrollments',
      'curriculum_templates',
      'curriculum_sessions',
      'treatment_curricula',
      'problem_lists',
      'case_conceptualizations',
      'maintenance_plans',
      'relaxation_practice_logs',
      'exposure_hierarchies',
      'problem_solving_records',
      'mood_logs',
      'behavioral_activations',
      'abc_records',
      'thought_records',
      'safety_plans',
      'suicide_risk_assessments',
      'gad7_responses',
      'gad7_assessments',
      'phq9_responses',
      'phq9_assessments',
      'counselor_approvals',
      'supervisor_counselor',
      'admin_profiles',
      'supervisor_profiles',
      'client_profiles',
      'counselor_profiles',
      'refresh_tokens',
      'users',
    ];

    for (const table of tables) {
      await queryRunner.query(`DROP TABLE IF EXISTS ${table}`);
    }
  }
}
