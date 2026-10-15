import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CreateNotificationTables — Phase 9 multi-channel notification.
 *
 * ADR-002 §3.2 + §3.3:
 * - notification_preferences: 1 row / user. Toggle channels + locale + quiet hours.
 * - notification_logs: audit trail, 1 row / channel / dispatch attempt.
 *
 * Khong luu noi dung message trong logs (chi event_type) de tranh PHI.
 */
export class CreateNotificationTables1750000003000 implements MigrationInterface {
  name = 'CreateNotificationTables1750000003000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── notification_preferences ─────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE notification_preferences (
        id                      nvarchar(64)   NOT NULL,
        user_id                 nvarchar(64)   NOT NULL,
        email_enabled           bit            NOT NULL CONSTRAINT DF_np_email DEFAULT 1,
        sms_enabled             bit            NOT NULL CONSTRAINT DF_np_sms DEFAULT 1,
        web_push_enabled        bit            NOT NULL CONSTRAINT DF_np_webpush DEFAULT 1,
        in_app_enabled          bit            NOT NULL CONSTRAINT DF_np_inapp DEFAULT 1,
        phone_number            nvarchar(20)   NULL,
        phone_verified_at       datetime2      NULL,
        quiet_hours_start       nvarchar(5)    NULL,
        quiet_hours_end         nvarchar(5)    NULL,
        web_push_subscription   nvarchar(4000) NULL,
        locale                  nvarchar(8)    NOT NULL CONSTRAINT DF_np_locale DEFAULT 'vi',
        created_at              datetime2      NOT NULL CONSTRAINT DF_np_created DEFAULT SYSUTCDATETIME(),
        updated_at              datetime2      NOT NULL CONSTRAINT DF_np_updated DEFAULT SYSUTCDATETIME(),
        deleted_at              datetime2      NULL,
        CONSTRAINT PK_notification_preferences PRIMARY KEY (id),
        CONSTRAINT FK_np_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);
    // 1 active preference / user
    await queryRunner.query(`
      CREATE UNIQUE INDEX UX_np_user_active
      ON notification_preferences (user_id, deleted_at)
      WHERE deleted_at IS NULL
    `);

    // ── notification_logs ────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE notification_logs (
        id              nvarchar(64)   NOT NULL,
        user_id         nvarchar(64)   NOT NULL,
        event_type      nvarchar(64)   NOT NULL,
        channel         nvarchar(16)   NOT NULL,
        status          nvarchar(16)   NOT NULL CONSTRAINT DF_nl_status DEFAULT 'queued',
        provider_id     nvarchar(256)  NULL,
        error_message   nvarchar(1000) NULL,
        sent_at         datetime2      NULL,
        delivered_at    datetime2      NULL,
        created_at      datetime2      NOT NULL CONSTRAINT DF_nl_created DEFAULT SYSUTCDATETIME(),
        updated_at      datetime2      NOT NULL CONSTRAINT DF_nl_updated DEFAULT SYSUTCDATETIME(),
        deleted_at      datetime2      NULL,
        CONSTRAINT PK_notification_logs PRIMARY KEY (id),
        CONSTRAINT CK_nl_channel CHECK (channel IN ('in_app','email','sms','web_push')),
        CONSTRAINT CK_nl_status CHECK (status IN ('queued','sent','delivered','failed','bounced','skipped'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IX_nl_user_created
      ON notification_logs (user_id, created_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IX_nl_event_channel_status
      ON notification_logs (event_type, channel, status)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS IX_nl_event_channel_status ON notification_logs');
    await queryRunner.query('DROP INDEX IF EXISTS IX_nl_user_created ON notification_logs');
    await queryRunner.query('DROP TABLE IF EXISTS notification_logs');
    await queryRunner.query('DROP INDEX IF EXISTS UX_np_user_active ON notification_preferences');
    await queryRunner.query('DROP TABLE IF EXISTS notification_preferences');
  }
}
