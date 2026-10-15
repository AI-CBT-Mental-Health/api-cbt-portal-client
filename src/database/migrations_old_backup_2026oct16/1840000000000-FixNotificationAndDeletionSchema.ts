import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FixNotificationAndDeletionSchema1840000000000 — repair schema drift cho
 * `notification_preferences` va `deletion_requests`.
 *
 * Tinh trang DB quan sat luc debug loi 500:
 *
 * 1) `notification_preferences`:
 *    - Thieu: web_push_enabled, in_app_enabled, phone_number, phone_verified_at,
 *      web_push_subscription, locale
 *    - Thua (schema cu): push_enabled, alert_assigned, alert_crisis, alert_message
 *    - quiet_hours_start/end kieu `time` (sai, entity muon `nvarchar(5)` "HH:MM")
 *
 * 2) `deletion_requests`:
 *    - Thieu: confirm_token, confirmed_at, scheduled_deletion_at (DB co
 *      `scheduled_at` sai ten), cancelled_at
 *    - status nvarchar(40) (entity muon nvarchar(16))
 *
 * Repair:
 *  - notification_preferences: drop cot thua, them cot thieu, doi kieu
 *    quiet_hours cot thanh nvarchar(5) (giu NULL neu co data).
 *  - deletion_requests: them cot thieu, doi ten scheduled_at ->
 *    scheduled_deletion_at, sua status length.
 *
 * Bang 2 table deu rong (0 rows) nen repair an toan.
 */
export class FixNotificationAndDeletionSchema1840000000000 implements MigrationInterface {
  name = 'FixNotificationAndDeletionSchema1840000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── 1) notification_preferences ─────────────────────────────────────
    // Drop moi default constraint lien quan den cot thua (schema cu).
    //  - Su dung truy van sys.default_constraints de xoa moi constraint dang
    //    tro vao cot (ten constraint tu sinh nen co the khac nhau giua cac
    //    moi truong).
    const dropDf = async (colName: string) => {
      const rows = (await queryRunner.query(
        `SELECT name FROM sys.default_constraints
         WHERE parent_object_id = OBJECT_ID('notification_preferences')
           AND COL_NAME(parent_object_id, parent_column_id) = @0`,
        [colName],
      )) as Array<{ name: string }>
      for (const r of rows) {
        await queryRunner.query(
          `ALTER TABLE notification_preferences DROP CONSTRAINT [${r.name}]`,
        )
      }
    }
    await dropDf('push_enabled')
    await dropDf('alert_assigned')
    await dropDf('alert_crisis')
    await dropDf('alert_message')

    // Drop cot thua (schema cu) neu con.
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'push_enabled') IS NOT NULL
        ALTER TABLE notification_preferences DROP COLUMN push_enabled
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'alert_assigned') IS NOT NULL
        ALTER TABLE notification_preferences DROP COLUMN alert_assigned
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'alert_crisis') IS NOT NULL
        ALTER TABLE notification_preferences DROP COLUMN alert_crisis
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'alert_message') IS NOT NULL
        ALTER TABLE notification_preferences DROP COLUMN alert_message
    `)

    // Doi kieu quiet_hours_start/end tu `time` -> `nvarchar(5)` (entity).
    //  - Neu cot hien tai la `time` -> DROP + ADD lai voi kieu moi.
    //  - Neu da la `nvarchar(5)` -> bo qua.
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c JOIN sys.types t ON c.user_type_id = t.user_type_id
        WHERE c.object_id = OBJECT_ID('notification_preferences')
          AND c.name = 'quiet_hours_start' AND t.name = 'time'
      ) BEGIN
        ALTER TABLE notification_preferences DROP COLUMN quiet_hours_start
        ALTER TABLE notification_preferences ADD quiet_hours_start nvarchar(5) NULL
      END
    `);
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c JOIN sys.types t ON c.user_type_id = t.user_type_id
        WHERE c.object_id = OBJECT_ID('notification_preferences')
          AND c.name = 'quiet_hours_end' AND t.name = 'time'
      ) BEGIN
        ALTER TABLE notification_preferences DROP COLUMN quiet_hours_end
        ALTER TABLE notification_preferences ADD quiet_hours_end nvarchar(5) NULL
      END
    `);

    // Them cot thieu (idempotent).
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'web_push_enabled') IS NULL
        ALTER TABLE notification_preferences ADD web_push_enabled bit NOT NULL CONSTRAINT DF_np_webpush_v2 DEFAULT 1
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'in_app_enabled') IS NULL
        ALTER TABLE notification_preferences ADD in_app_enabled bit NOT NULL CONSTRAINT DF_np_inapp_v2 DEFAULT 1
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'phone_number') IS NULL
        ALTER TABLE notification_preferences ADD phone_number nvarchar(20) NULL
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'phone_verified_at') IS NULL
        ALTER TABLE notification_preferences ADD phone_verified_at datetime2 NULL
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'web_push_subscription') IS NULL
        ALTER TABLE notification_preferences ADD web_push_subscription nvarchar(4000) NULL
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'locale') IS NULL
        ALTER TABLE notification_preferences ADD locale nvarchar(8) NOT NULL CONSTRAINT DF_np_locale_v2 DEFAULT 'vi'
    `);

    // ── 2) deletion_requests ────────────────────────────────────────────
    // ALTER COLUMN bi chan boi index chua cot status (neu index ton tai).
    // Can drop index truoc, alter, roi recreate.
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE object_id = OBJECT_ID('deletion_requests') AND name = 'IX_dr_scheduled_status'
      ) BEGIN
        DROP INDEX IX_dr_scheduled_status ON deletion_requests
      END
    `);
    // Doi ten scheduled_at -> scheduled_deletion_at (entity dung ten nay).
    await queryRunner.query(`
      IF COL_LENGTH('deletion_requests', 'scheduled_at') IS NOT NULL
        AND COL_LENGTH('deletion_requests', 'scheduled_deletion_at') IS NULL
        EXEC sp_rename 'deletion_requests.scheduled_at', 'scheduled_deletion_at', 'COLUMN'
    `);
    // Sua status length neu dang > 16.
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('deletion_requests')
          AND c.name = 'status' AND c.max_length <> 16
      ) BEGIN
        ALTER TABLE deletion_requests ALTER COLUMN status nvarchar(16) NOT NULL
      END
    `);
    // Recreate index sau alter.
    await queryRunner.query(`
      IF NOT EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE object_id = OBJECT_ID('deletion_requests') AND name = 'IX_dr_scheduled_status'
      ) BEGIN
        CREATE INDEX IX_dr_scheduled_status ON deletion_requests (scheduled_deletion_at, status)
      END
    `);

    // Them cot thieu.
    await queryRunner.query(`
      IF COL_LENGTH('deletion_requests', 'confirm_token') IS NULL
        ALTER TABLE deletion_requests ADD confirm_token nvarchar(128) NULL
    `);
    await queryRunner.query(`
      IF COL_LENGTH('deletion_requests', 'confirmed_at') IS NULL
        ALTER TABLE deletion_requests ADD confirmed_at datetime2 NULL
    `);
    await queryRunner.query(`
      IF COL_LENGTH('deletion_requests', 'cancelled_at') IS NULL
        ALTER TABLE deletion_requests ADD cancelled_at datetime2 NULL
    `);

    // Unique index cho confirm_token (entity co unique: true).
    await queryRunner.query(`
      IF NOT EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE object_id = OBJECT_ID('deletion_requests') AND name = 'UX_deletion_requests_confirm_token'
      )
        CREATE UNIQUE INDEX UX_deletion_requests_confirm_token
        ON deletion_requests (confirm_token)
        WHERE confirm_token IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Reverse: xoa cac cot vua them. KHONG phuc hoi cot cu (push_enabled,
    // alert_*) do migration down nay chi rollback sua-sai.
    await queryRunner.query(`
      IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_deletion_requests_confirm_token')
        DROP INDEX UX_deletion_requests_confirm_token ON deletion_requests
    `);
    await queryRunner.query(`
      IF COL_LENGTH('deletion_requests', 'cancelled_at') IS NOT NULL
        ALTER TABLE deletion_requests DROP COLUMN cancelled_at
    `);
    await queryRunner.query(`
      IF COL_LENGTH('deletion_requests', 'confirmed_at') IS NOT NULL
        ALTER TABLE deletion_requests DROP COLUMN confirmed_at
    `);
    await queryRunner.query(`
      IF COL_LENGTH('deletion_requests', 'confirm_token') IS NOT NULL
        ALTER TABLE deletion_requests DROP COLUMN confirm_token
    `);
    // Re-rename scheduled_deletion_at -> scheduled_at.
    await queryRunner.query(`
      IF COL_LENGTH('deletion_requests', 'scheduled_deletion_at') IS NOT NULL
        AND COL_LENGTH('deletion_requests', 'scheduled_at') IS NULL
        EXEC sp_rename 'deletion_requests.scheduled_deletion_at', 'scheduled_at', 'COLUMN'
    `);
    // Revert status length ve 40.
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('deletion_requests')
          AND c.name = 'status' AND c.max_length = 16
      ) BEGIN
        ALTER TABLE deletion_requests ALTER COLUMN status nvarchar(40) NOT NULL
      END
    `);

    // notification_preferences: drop cot them.
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'locale') IS NOT NULL
        ALTER TABLE notification_preferences DROP CONSTRAINT DF_np_locale
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'locale') IS NOT NULL
        ALTER TABLE notification_preferences DROP COLUMN locale
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'web_push_subscription') IS NOT NULL
        ALTER TABLE notification_preferences DROP COLUMN web_push_subscription
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'phone_verified_at') IS NOT NULL
        ALTER TABLE notification_preferences DROP COLUMN phone_verified_at
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'phone_number') IS NOT NULL
        ALTER TABLE notification_preferences DROP COLUMN phone_number
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'in_app_enabled') IS NOT NULL
        BEGIN
          ALTER TABLE notification_preferences DROP CONSTRAINT DF_np_inapp
          ALTER TABLE notification_preferences DROP COLUMN in_app_enabled
        END
    `);
    await queryRunner.query(`
      IF COL_LENGTH('notification_preferences', 'web_push_enabled') IS NOT NULL
        BEGIN
          ALTER TABLE notification_preferences DROP CONSTRAINT DF_np_webpush
          ALTER TABLE notification_preferences DROP COLUMN web_push_enabled
        END
    `);
    // Revert quiet_hours types.
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c JOIN sys.types t ON c.user_type_id = t.user_type_id
        WHERE c.object_id = OBJECT_ID('notification_preferences')
          AND c.name = 'quiet_hours_start' AND t.name = 'nvarchar'
      ) BEGIN
        ALTER TABLE notification_preferences DROP COLUMN quiet_hours_start
        ALTER TABLE notification_preferences ADD quiet_hours_start time NULL
      END
    `);
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c JOIN sys.types t ON c.user_type_id = t.user_type_id
        WHERE c.object_id = OBJECT_ID('notification_preferences')
          AND c.name = 'quiet_hours_end' AND t.name = 'nvarchar'
      ) BEGIN
        ALTER TABLE notification_preferences DROP COLUMN quiet_hours_end
        ALTER TABLE notification_preferences ADD quiet_hours_end time NULL
      END
    `);
  }
}
