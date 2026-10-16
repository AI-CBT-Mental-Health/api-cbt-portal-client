import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FixNotificationLogsSchema1840000001000 — repair schema cho `notification_logs`.
 *
 * Bang DB thuc te luc debug loi 500 o `/notifications/logs`:
 *  - Thieu: `event_type` (entity can), `provider_id`, `delivered_at`
 *  - Thua (schema cu): `type` (entity dung `event_type`),
 *    `recipient`, `subject`, `body`, `retry_count`
 *  - `channel` length 40 (entity muon 16), `error_message` length 2000 (entity muon 1000)
 *  - `status` length 40 (entity muon 16)
 *
 * Bang rong (0 row) nen repair an toan:
 *  1) Drop cot thua + default constraints cu
 *  2) Doi length `channel`/`status`/`error_message` ve dung entity
 *  3) Them cot thieu (event_type, provider_id, delivered_at)
 *  4) Them unique index nho da tao trong CreateNotificationTables (CHECK constraint
 *     channel/status vi bang moi nen khong can recreate, van con trong DB)
 */
export class FixNotificationLogsSchema1840000001000 implements MigrationInterface {
  name = 'FixNotificationLogsSchema1840000001000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1) Drop moi default constraint lien quan cot cu (neu con).
    const dropDf = async (colName: string) => {
      const rows = (await queryRunner.query(
        `SELECT name FROM sys.default_constraints
         WHERE parent_object_id = OBJECT_ID('notification_logs')
           AND COL_NAME(parent_object_id, parent_column_id) = @0`,
        [colName],
      )) as Array<{ name: string }>
      for (const r of rows) {
        await queryRunner.query(`ALTER TABLE notification_logs DROP CONSTRAINT [${r.name}]`)
      }
    }
    await dropDf('type')
    await dropDf('retry_count')
    await dropDf('channel')
    await dropDf('status')

    // 2) Drop cot thua (schema cu) neu con.
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'type') IS NOT NULL
        ALTER TABLE notification_logs DROP COLUMN type
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'recipient') IS NOT NULL
        ALTER TABLE notification_logs DROP COLUMN recipient
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'subject') IS NOT NULL
        ALTER TABLE notification_logs DROP COLUMN subject
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'body') IS NOT NULL
        ALTER TABLE notification_logs DROP COLUMN body
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'retry_count') IS NOT NULL
        ALTER TABLE notification_logs DROP COLUMN retry_count
    `)

    // 3) Doi length cac cot dung entity quy dinh.
    //  - nvarchar(N) luu max_length = 2*N bytes (UTF-16), nen check theo byte.
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_logs')
          AND c.name = 'channel' AND c.max_length <> 32
      ) BEGIN
        ALTER TABLE notification_logs ALTER COLUMN channel nvarchar(16) NOT NULL
      END
    `)
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_logs')
          AND c.name = 'status' AND c.max_length <> 32
      ) BEGIN
        ALTER TABLE notification_logs ALTER COLUMN status nvarchar(16) NOT NULL
      END
    `)
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_logs')
          AND c.name = 'error_message' AND c.max_length <> 2000
      ) BEGIN
        ALTER TABLE notification_logs ALTER COLUMN error_message nvarchar(1000) NULL
      END
    `)

    // 4) Them cot thieu.  - Su nvarchar(64) → max_length 128.
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'event_type') IS NULL
        ALTER TABLE notification_logs ADD event_type nvarchar(64) NOT NULL CONSTRAINT DF_nl_event_type DEFAULT 'system'
    `)
    // Dam bao length cua event_type/provider_id cung khop entity.
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_logs')
          AND c.name = 'event_type' AND c.max_length <> 128
      ) BEGIN
        ALTER TABLE notification_logs ALTER COLUMN event_type nvarchar(64) NOT NULL
      END
    `)
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_logs')
          AND c.name = 'provider_id' AND c.max_length <> 512
      ) BEGIN
        ALTER TABLE notification_logs ALTER COLUMN provider_id nvarchar(256) NULL
      END
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'provider_id') IS NULL
        ALTER TABLE notification_logs ADD provider_id nvarchar(256) NULL
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'delivered_at') IS NULL
        ALTER TABLE notification_logs ADD delivered_at datetime2 NULL
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Reverse: them cot cu, khoi phuc cot thieu.
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'delivered_at') IS NOT NULL
        ALTER TABLE notification_logs DROP COLUMN delivered_at
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'provider_id') IS NOT NULL
        ALTER TABLE notification_logs DROP COLUMN provider_id
    `)
    await queryRunner.query(`
      IF OBJECT_ID('DF_nl_event_type', 'D') IS NOT NULL
        ALTER TABLE notification_logs DROP CONSTRAINT DF_nl_event_type
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'event_type') IS NOT NULL
        ALTER TABLE notification_logs DROP COLUMN event_type
    `)

    // Revert lengths.
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_logs')
          AND c.name = 'error_message' AND c.max_length = 1000
      ) BEGIN
        ALTER TABLE notification_logs ALTER COLUMN error_message nvarchar(2000) NULL
      END
    `)
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_logs')
          AND c.name = 'status' AND c.max_length = 16
      ) BEGIN
        ALTER TABLE notification_logs ALTER COLUMN status nvarchar(40) NOT NULL
      END
    `)
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_logs')
          AND c.name = 'channel' AND c.max_length = 16
      ) BEGIN
        ALTER TABLE notification_logs ALTER COLUMN channel nvarchar(40) NOT NULL
      END
    `)

    // Recreate cot cu.
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'type') IS NULL
        ALTER TABLE notification_logs ADD type nvarchar(80) NOT NULL CONSTRAINT DF_nl_type DEFAULT 'system'
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'retry_count') IS NULL
        ALTER TABLE notification_logs ADD retry_count int NOT NULL CONSTRAINT DF_nl_retry DEFAULT 0
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'recipient') IS NULL
        ALTER TABLE notification_logs ADD recipient nvarchar(510) NULL
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'subject') IS NULL
        ALTER TABLE notification_logs ADD subject nvarchar(510) NULL
    `)
    await queryRunner.query(`
      IF COL_LENGTH('notification_logs', 'body') IS NULL
        ALTER TABLE notification_logs ADD body nvarchar(MAX) NULL
    `)
  }
}
