import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CreateRetentionAndArchiveSchema — Phase 10 retention + right-to-delete.
 *
 * ADR-002 §10.1 + §10.5:
 *
 * 1. Schema `archive` (cung DB, read-only logic qua app).
 * 2. 8 archive tables (mirror main schema, khong FK, doc-only):
 *    - archive.chat_messages
 *    - archive.chat_threads
 *    - archive.connection_requests
 *    - archive.therapy_sessions
 *    - archive.audit_logs
 *    - archive.alerts
 *    - archive.notification_logs
 *    - archive.refresh_tokens
 * 3. data_retention_policies (8 policy rows seed qua run-seeds).
 * 4. deletion_requests (user request + 7-day cooling-off).
 *
 * Luu y: archive tables khong co FK tranh cycle. Khi move row vao archive
 * se set `original_id` de trace back neu can.
 */
export class CreateRetentionAndArchiveSchema1780000000000 implements MigrationInterface {
  name = 'CreateRetentionAndArchiveSchema1780000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── Schema ─────────────────────────────────────────────────────────────
    await queryRunner.query(`
      IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'archive')
        EXEC('CREATE SCHEMA archive')
    `);

    // ── data_retention_policies ─────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE data_retention_policies (
        id              nvarchar(64)  NOT NULL,
        entity          nvarchar(64)  NOT NULL,
        retention_days  int           NOT NULL,
        action          nvarchar(16)  NOT NULL,
        is_medical      bit           NOT NULL CONSTRAINT DF_drp_medical DEFAULT 0,
        cutoff_column   nvarchar(64)  NOT NULL CONSTRAINT DF_drp_cutoff DEFAULT 'created_at',
        last_run_at     datetime2     NULL,
        last_row_count  int           NULL,
        created_at      datetime2     NOT NULL CONSTRAINT DF_drp_created DEFAULT SYSUTCDATETIME(),
        updated_at      datetime2     NOT NULL CONSTRAINT DF_drp_updated DEFAULT SYSUTCDATETIME(),
        deleted_at      datetime2     NULL,
        CONSTRAINT PK_data_retention_policies PRIMARY KEY (id),
        CONSTRAINT UX_drp_entity_active UNIQUE (entity, deleted_at),
        CONSTRAINT CK_drp_action CHECK (action IN ('archive','purge','anonymize'))
      )
    `);

    // ── deletion_requests ───────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE deletion_requests (
        id                       nvarchar(64)  NOT NULL,
        user_id                  nvarchar(64)  NOT NULL,
        status                   nvarchar(16)  NOT NULL CONSTRAINT DF_dr_status DEFAULT 'pending',
        reason                   nvarchar(1000) NULL,
        confirm_token            nvarchar(128) NOT NULL,
        confirmed_at             datetime2     NULL,
        scheduled_deletion_at    datetime2     NULL,
        completed_at             datetime2     NULL,
        cancelled_at             datetime2     NULL,
        created_at               datetime2     NOT NULL CONSTRAINT DF_dr_created DEFAULT SYSUTCDATETIME(),
        updated_at               datetime2     NOT NULL CONSTRAINT DF_dr_updated DEFAULT SYSUTCDATETIME(),
        deleted_at               datetime2     NULL,
        CONSTRAINT PK_deletion_requests PRIMARY KEY (id),
        CONSTRAINT FK_dr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE NO ACTION,
        CONSTRAINT CK_dr_status CHECK (status IN ('pending','confirmed','completed','cancelled'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IX_dr_user_status ON deletion_requests (user_id, status)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX UX_dr_confirm_token ON deletion_requests (confirm_token) WHERE deleted_at IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IX_dr_scheduled_status ON deletion_requests (scheduled_deletion_at, status)
        WHERE deleted_at IS NULL AND status = 'confirmed'
    `);

    // ── Archive tables (mirror main, them original_id + original_created_at) ──

    // archive.chat_messages
    await queryRunner.query(`
      CREATE TABLE archive.chat_messages (
        original_id          nvarchar(64)  NOT NULL,
        original_created_at  datetime2     NOT NULL,
        archived_at          datetime2     NOT NULL CONSTRAINT DF_arc_cm_archived DEFAULT SYSUTCDATETIME(),
        thread_id            nvarchar(64)  NULL,
        sender_id            nvarchar(64)  NULL,
        sender_role          nvarchar(16)  NULL,
        body                 nvarchar(4000) NULL,
        client_message_id    nvarchar(64)  NULL,
        read_at              datetime2     NULL,
        ciphertext           varbinary(8000) NULL,
        nonce                varbinary(24) NULL,
        sender_pubkey_id     nvarchar(64)  NULL,
        CONSTRAINT PK_arc_chat_messages PRIMARY KEY (original_id, original_created_at)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_cm_thread ON archive.chat_messages (thread_id, original_created_at)
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_cm_sender ON archive.chat_messages (sender_id)
    `);

    // archive.chat_threads
    await queryRunner.query(`
      CREATE TABLE archive.chat_threads (
        original_id            nvarchar(64)  NOT NULL,
        original_created_at    datetime2     NOT NULL,
        archived_at            datetime2     NOT NULL CONSTRAINT DF_arc_ct_archived DEFAULT SYSUTCDATETIME(),
        client_id              nvarchar(64)  NULL,
        counselor_id           nvarchar(64)  NULL,
        client_alias           nvarchar(16)  NULL,
        last_message_at        datetime2     NULL,
        client_unread_count    int           NULL,
        counselor_unread_count int           NULL,
        original_archived_at   datetime2     NULL,
        CONSTRAINT PK_arc_chat_threads PRIMARY KEY (original_id, original_created_at)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_ct_client ON archive.chat_threads (client_id, original_created_at)
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_ct_counselor ON archive.chat_threads (counselor_id, original_created_at)
    `);

    // archive.connection_requests
    await queryRunner.query(`
      CREATE TABLE archive.connection_requests (
        original_id         nvarchar(64)  NOT NULL,
        original_created_at datetime2     NOT NULL,
        archived_at         datetime2     NOT NULL CONSTRAINT DF_arc_cr_archived DEFAULT SYSUTCDATETIME(),
        client_id           nvarchar(64)  NULL,
        counselor_id        nvarchar(64)  NULL,
        status              nvarchar(20)  NULL,
        message             nvarchar(1000) NULL,
        proposed_at         datetime2     NULL,
        responded_at        datetime2     NULL,
        decline_reason      nvarchar(500) NULL,
        session_id          nvarchar(64)  NULL,
        race_group_id       nvarchar(64)  NULL,
        race_expires_at     datetime2     NULL,
        race_position       int           NULL,
        CONSTRAINT PK_arc_connection_requests PRIMARY KEY (original_id, original_created_at)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_cr_client ON archive.connection_requests (client_id, original_created_at)
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_cr_counselor ON archive.connection_requests (counselor_id, original_created_at)
    `);

    // archive.therapy_sessions
    await queryRunner.query(`
      CREATE TABLE archive.therapy_sessions (
        original_id         nvarchar(64)  NOT NULL,
        original_created_at datetime2     NOT NULL,
        archived_at         datetime2     NOT NULL CONSTRAINT DF_arc_ts_archived DEFAULT SYSUTCDATETIME(),
        client_id           nvarchar(64)  NULL,
        client_name         nvarchar(255) NULL,
        counselor_id        nvarchar(64)  NULL,
        course_id           nvarchar(64)  NULL,
        session_number      int           NULL,
        title               nvarchar(500) NULL,
        scheduled_at        datetime2     NULL,
        duration_min        int           NULL,
        status              nvarchar(20)  NULL,
        type                nvarchar(20)  NULL,
        video_url           nvarchar(500) NULL,
        notes               nvarchar(4000) NULL,
        recurring_rule_id   nvarchar(64)  NULL,
        CONSTRAINT PK_arc_therapy_sessions PRIMARY KEY (original_id, original_created_at)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_ts_client ON archive.therapy_sessions (client_id, original_created_at)
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_ts_counselor ON archive.therapy_sessions (counselor_id, original_created_at)
    `);

    // archive.audit_logs
    await queryRunner.query(`
      CREATE TABLE archive.audit_logs (
        original_id         nvarchar(64)  NOT NULL,
        original_created_at datetime2     NOT NULL,
        archived_at         datetime2     NOT NULL CONSTRAINT DF_arc_al_archived DEFAULT SYSUTCDATETIME(),
        actor_id            nvarchar(64)  NULL,
        action              nvarchar(64)  NULL,
        entity              nvarchar(64)  NULL,
        entity_id           nvarchar(64)  NULL,
        metadata            nvarchar(max) NULL,
        ip_address          nvarchar(64)  NULL,
        user_agent          nvarchar(500) NULL,
        CONSTRAINT PK_arc_audit_logs PRIMARY KEY (original_id, original_created_at)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_al_entity ON archive.audit_logs (entity, entity_id)
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_al_actor ON archive.audit_logs (actor_id, original_created_at)
    `);

    // archive.alerts
    await queryRunner.query(`
      CREATE TABLE archive.alerts (
        original_id         nvarchar(64)  NOT NULL,
        original_created_at datetime2     NOT NULL,
        archived_at         datetime2     NOT NULL CONSTRAINT DF_arc_ale_archived DEFAULT SYSUTCDATETIME(),
        client_id           nvarchar(64)  NULL,
        counselor_id        nvarchar(64)  NULL,
        severity            nvarchar(16)  NULL,
        type                nvarchar(32)  NULL,
        title               nvarchar(500) NULL,
        description         nvarchar(2000) NULL,
        triggered_at        datetime2     NULL,
        status              nvarchar(20)  NULL,
        assigned_to         nvarchar(64)  NULL,
        resolution_notes    nvarchar(2000) NULL,
        resolved_at         datetime2     NULL,
        CONSTRAINT PK_arc_alerts PRIMARY KEY (original_id, original_created_at)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_ale_client ON archive.alerts (client_id, original_created_at)
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_ale_status ON archive.alerts (status, original_created_at)
    `);

    // archive.notification_logs
    await queryRunner.query(`
      CREATE TABLE archive.notification_logs (
        original_id         nvarchar(64)  NOT NULL,
        original_created_at datetime2     NOT NULL,
        archived_at         datetime2     NOT NULL CONSTRAINT DF_arc_nl_archived DEFAULT SYSUTCDATETIME(),
        user_id             nvarchar(64)  NULL,
        event_type          nvarchar(64)  NULL,
        channel             nvarchar(16)  NULL,
        status              nvarchar(16)  NULL,
        provider_id         nvarchar(256) NULL,
        error_message       nvarchar(1000) NULL,
        sent_at             datetime2     NULL,
        delivered_at        datetime2     NULL,
        CONSTRAINT PK_arc_notification_logs PRIMARY KEY (original_id, original_created_at)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_nl_user ON archive.notification_logs (user_id, original_created_at)
    `);

    // archive.refresh_tokens
    await queryRunner.query(`
      CREATE TABLE archive.refresh_tokens (
        original_id         nvarchar(64)  NOT NULL,
        original_created_at datetime2     NOT NULL,
        archived_at         datetime2     NOT NULL CONSTRAINT DF_arc_rt_archived DEFAULT SYSUTCDATETIME(),
        user_id             nvarchar(64)  NULL,
        token_hash          nvarchar(128) NULL,
        expires_at          datetime2     NULL,
        revoked_at          datetime2     NULL,
        user_agent          nvarchar(500) NULL,
        ip_address          nvarchar(64)  NULL,
        CONSTRAINT PK_arc_refresh_tokens PRIMARY KEY (original_id, original_created_at)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IX_arc_rt_user ON archive.refresh_tokens (user_id, original_created_at)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Drop tables (reverse order)
    await queryRunner.query('DROP TABLE IF EXISTS archive.refresh_tokens')
    await queryRunner.query('DROP TABLE IF EXISTS archive.notification_logs')
    await queryRunner.query('DROP TABLE IF EXISTS archive.alerts')
    await queryRunner.query('DROP TABLE IF EXISTS archive.audit_logs')
    await queryRunner.query('DROP TABLE IF EXISTS archive.therapy_sessions')
    await queryRunner.query('DROP TABLE IF EXISTS archive.connection_requests')
    await queryRunner.query('DROP TABLE IF EXISTS archive.chat_threads')
    await queryRunner.query('DROP TABLE IF EXISTS archive.chat_messages')

    await queryRunner.query('DROP INDEX IF EXISTS IX_dr_scheduled_status ON deletion_requests')
    await queryRunner.query('DROP INDEX IF EXISTS UX_dr_confirm_token ON deletion_requests')
    await queryRunner.query('DROP INDEX IF EXISTS IX_dr_user_status ON deletion_requests')
    await queryRunner.query('DROP TABLE IF EXISTS deletion_requests')

    await queryRunner.query('DROP TABLE IF EXISTS data_retention_policies')

    // Note: KHONG drop schema 'archive' (co the chua table tu Phase 12+).
  }
}
