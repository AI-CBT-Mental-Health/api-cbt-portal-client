import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FixNotificationSchemaLengths — chinh sua column lengths trong cac bang
 * notification de phu hop voi entity.
 *
 * Chi sua LENGTH (max_length) cua cot. Khong thay doi kieu du lieu.
 * Neu cot co data vuot qua length moi, ALTER se that bai — truong hop nay
 * khong xay ra trong dev/staging moi.
 */
export class FixNotificationSchemaLengths1840000002000 implements MigrationInterface {
  name = 'FixNotificationSchemaLengths1840000002000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── notification_preferences ────────────────────────────────────────
    // web_push_subscription nvarchar(2000) → nvarchar(4000)
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_preferences')
          AND c.name = 'web_push_subscription' AND c.max_length < 4000
      )
        ALTER TABLE notification_preferences
        ALTER COLUMN web_push_subscription nvarchar(4000) NULL
    `);

    // ── deletion_requests ───────────────────────────────────────────
    // ALTER COLUMN bi chan boi index chua cot status.
    // Can drop index truoc, alter, roi recreate.
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE object_id = OBJECT_ID('deletion_requests') AND name = 'IX_dr_scheduled_status'
      ) BEGIN
        DROP INDEX IX_dr_scheduled_status ON deletion_requests
      END
    `);
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('deletion_requests')
          AND c.name = 'status' AND c.max_length <> 16
      ) BEGIN
        ALTER TABLE deletion_requests ALTER COLUMN status nvarchar(16) NOT NULL
      END
    `);
    await queryRunner.query(`
      IF NOT EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE object_id = OBJECT_ID('deletion_requests') AND name = 'IX_dr_scheduled_status'
      ) BEGIN
        CREATE INDEX IX_dr_scheduled_status ON deletion_requests (scheduled_deletion_at, status)
      END
    `);
  }

  public async down(): Promise<void> {
    // No-op: day chi la sua length de khop entity, down() khong restore ve
    // gia tri sai (se khong hieu ich va co the gay mat data neu cot co
    // data vuot qua length cu).
  }
}
