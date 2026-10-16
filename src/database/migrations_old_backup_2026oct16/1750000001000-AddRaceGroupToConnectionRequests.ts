import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AddRaceGroupToConnectionRequests — them cot race group cho Q1 D+ (auto-match race).
 *
 * ADR-002 §3.1:
 * - `race_group_id`: UUID nhom 3 requests cung 1 race.
 * - `race_expires_at`: thoi diem timeout (mang dinh 2h sau khi tao race).
 * - `race_position`: vi tri trong top-3 (1, 2, 3) — hien thi UI.
 *
 * Cac cot nullable — request don le (flow cu PLAN-001) khong can race group.
 */
export class AddRaceGroupToConnectionRequests1750000001000 implements MigrationInterface {
  name = 'AddRaceGroupToConnectionRequests1750000001000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE connection_requests ADD
        race_group_id   nvarchar(64) NULL,
        race_expires_at datetime2    NULL,
        race_position   int          NULL
    `);

    // Index cho query race state: (race_group_id, status) chi voi race rows.
    await queryRunner.query(`
      CREATE INDEX IX_connection_requests_race
      ON connection_requests (race_group_id, status)
      WHERE race_group_id IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS IX_connection_requests_race ON connection_requests');
    await queryRunner.query('ALTER TABLE connection_requests DROP COLUMN race_position');
    await queryRunner.query('ALTER TABLE connection_requests DROP COLUMN race_expires_at');
    await queryRunner.query('ALTER TABLE connection_requests DROP COLUMN race_group_id');
  }
}
