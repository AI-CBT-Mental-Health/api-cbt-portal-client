import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FixNotificationSchemaLengths1840000002000 — sua cac cot `max_length` cua
 * `notification_logs` va `notification_preferences` de khop entity.
 *
 *  - Trong SQL Server, `nvarchar(N)` luu `max_length = 2*N` bytes (UTF-16).
 *    Migration cu check `<> N` nen khong match voi gia tri byte, bo qua.
 *  - Migration nay check theo BYTE nen chay dung.
 *
 * Bang 2 table deu rong (0 row) nen ALTER COLUMN an toan.
 */
export class FixNotificationSchemaLengths1840000002000 implements MigrationInterface {
  name = 'FixNotificationSchemaLengths1840000002000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── notification_logs ─────────────────────────────────────────────
    //  - channel nvarchar(16)   → max_length 32  (entity)
    //  - status  nvarchar(16)   → max_length 32  (entity)
    //  - error_message nvarchar(1000) → max_length 2000 (entity)
    //  - event_type nvarchar(64) → max_length 128 (entity)
    //  - provider_id nvarchar(256) → max_length 512 (entity)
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

    // ── notification_preferences ──────────────────────────────────────
    //  - locale nvarchar(8) → max_length 16 (entity)  -- hien tai 16 = 8*2 OK
    //  - phone_number nvarchar(20) → max_length 40 (entity) -- hien tai 40 OK
    //  - web_push_subscription nvarchar(4000) → max_length 8000 -- hien tai 8000 OK
    //  - quiet_hours_start/end nvarchar(5) → max_length 10 -- hien tai 10 OK
    //  - phone_number + web_push_subscription: da OK. Them ensure neu sau
    //    nao migration khac sua.
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_preferences')
          AND c.name = 'phone_number' AND c.max_length <> 40
      ) BEGIN
        ALTER TABLE notification_preferences ALTER COLUMN phone_number nvarchar(20) NULL
      END
    `)
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('notification_preferences')
          AND c.name = 'web_push_subscription' AND c.max_length <> 8000
      ) BEGIN
        ALTER TABLE notification_preferences ALTER COLUMN web_push_subscription nvarchar(4000) NULL
      END
    `)

    // ── deletion_requests ───────────────────────────────────────────
    //  - status nvarchar(16) → max_length 32 (entity)
    //  - reason nvarchar(1000) → max_length 2000 -- hien tai 2000 OK
    //  - confirm_token nvarchar(128) → max_length 256 -- hien tai 256 OK
    await queryRunner.query(`
      IF EXISTS (
        SELECT 1 FROM sys.columns c
        WHERE c.object_id = OBJECT_ID('deletion_requests')
          AND c.name = 'status' AND c.max_length <> 32
      ) BEGIN
        ALTER TABLE deletion_requests ALTER COLUMN status nvarchar(16) NOT NULL
      END
    `)
  }

  public async down(): Promise<void> {
    // No-op: day chi la sua length de khop entity, down() khong restore ve
    // gia tri sai (se khong hieu ich va co the gay mat data neu cot co
    // data vuot qua length cu).
  }
}
