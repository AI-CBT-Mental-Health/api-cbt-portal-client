import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * FixConnectionRequestSchema — repair thu cong khi schema DB bi drift so voi
 * entity (do manual intervention truoc do).
 *
 * Tinh trang DB truoc khi repair (quan sat luc debug loi 500
 * "Invalid column name 'race_position'"):
 *  - Cột `race_group` (SAI TEN, khong co `_id`) ton tai nhung rong.
 *  - KHONG co `race_group_id`, `race_expires_at`, `race_position` ma
 *    migration 1750000001000 da apply (id=6).
 *  - Cột `terminated_at` ton tai (thua, khong co trong entity) nhung rong.
 *  - Bang `connection_requests` rong (0 rows) nen co the drop/add cot an toan.
 *
 * Buoc repair:
 *  1. Drop `race_group` (sai ten, da duoc tao manual, rong).
 *  2. Drop `terminated_at` (thua, rong).
 *  3. Them lai 3 cot `race_group_id`, `race_expires_at`, `race_position`
 *     (giong nhu migration 1750000001000, nhung ap ly cho DB hien tai vi
 *     3 cot da bi mat).
 *  4. Recreate filtered index `IX_connection_requests_race` (neu chua co).
 *  5. Repair archive.connection_requests neu thieu 3 cot (check table ton tai).
 */
export class FixConnectionRequestSchema1830000000000 implements MigrationInterface {
  name = 'FixConnectionRequestSchema1830000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Drop cot sai ten + cot thua (neu co).
    await queryRunner.query(`
      IF COL_LENGTH('connection_requests', 'race_group') IS NOT NULL
        ALTER TABLE connection_requests DROP COLUMN race_group
    `);
    await queryRunner.query(`
      IF COL_LENGTH('connection_requests', 'terminated_at') IS NOT NULL
        ALTER TABLE connection_requests DROP COLUMN terminated_at
    `);

    // 2. Them 3 cot race (idempotent — kiem tra truoc khi ADD).
    await queryRunner.query(`
      IF COL_LENGTH('connection_requests', 'race_group_id') IS NULL
        ALTER TABLE connection_requests ADD race_group_id nvarchar(64) NULL
    `);
    await queryRunner.query(`
      IF COL_LENGTH('connection_requests', 'race_expires_at') IS NULL
        ALTER TABLE connection_requests ADD race_expires_at datetime2 NULL
    `);
    await queryRunner.query(`
      IF COL_LENGTH('connection_requests', 'race_position') IS NULL
        ALTER TABLE connection_requests ADD race_position int NULL
    `);

    // 3. Recreate filtered index neu chua co.
    await queryRunner.query(`
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_connection_requests_race')
        CREATE INDEX IX_connection_requests_race
        ON connection_requests (race_group_id, status)
        WHERE race_group_id IS NOT NULL
    `);

    // 4. Repair archive.connection_requests — them 3 cot neu thieu.
    //    Chi sua khi table ton tai (schema archive co the chua duoc tao neu
    //    migration 1780000000000 chua chay trong moi truong nay — nhung
    //    thuc te migrations table da co id=11, nen se ton tai; check phong
    //    truong hop moi truong custom).
    await queryRunner.query(`
      IF OBJECT_ID('archive.connection_requests', 'U') IS NOT NULL
        AND COL_LENGTH('archive.connection_requests', 'race_group_id') IS NULL
        ALTER TABLE archive.connection_requests ADD race_group_id nvarchar(64) NULL
    `);
    await queryRunner.query(`
      IF OBJECT_ID('archive.connection_requests', 'U') IS NOT NULL
        AND COL_LENGTH('archive.connection_requests', 'race_expires_at') IS NULL
        ALTER TABLE archive.connection_requests ADD race_expires_at datetime2 NULL
    `);
    await queryRunner.query(`
      IF OBJECT_ID('archive.connection_requests', 'U') IS NOT NULL
        AND COL_LENGTH('archive.connection_requests', 'race_position') IS NULL
        ALTER TABLE archive.connection_requests ADD race_position int NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Reverse: drop filtered index + 3 cot race vua them.
    // KHONG phuc hoi `race_group` hay `terminated_at` (do migration down nay
    // chi de rollback sua-sai, khong nen recreate cac cot sai).
    await queryRunner.query(`
      IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_connection_requests_race')
        DROP INDEX IX_connection_requests_race ON connection_requests
    `);
    await queryRunner.query(`
      IF COL_LENGTH('connection_requests', 'race_position') IS NOT NULL
        ALTER TABLE connection_requests DROP COLUMN race_position
    `);
    await queryRunner.query(`
      IF COL_LENGTH('connection_requests', 'race_expires_at') IS NOT NULL
        ALTER TABLE connection_requests DROP COLUMN race_expires_at
    `);
    await queryRunner.query(`
      IF COL_LENGTH('connection_requests', 'race_group_id') IS NOT NULL
        ALTER TABLE connection_requests DROP COLUMN race_group_id
    `);

    await queryRunner.query(`
      IF OBJECT_ID('archive.connection_requests', 'U') IS NOT NULL
        AND COL_LENGTH('archive.connection_requests', 'race_position') IS NOT NULL
        ALTER TABLE archive.connection_requests DROP COLUMN race_position
    `);
    await queryRunner.query(`
      IF OBJECT_ID('archive.connection_requests', 'U') IS NOT NULL
        AND COL_LENGTH('archive.connection_requests', 'race_expires_at') IS NOT NULL
        ALTER TABLE archive.connection_requests DROP COLUMN race_expires_at
    `);
    await queryRunner.query(`
      IF OBJECT_ID('archive.connection_requests', 'U') IS NOT NULL
        AND COL_LENGTH('archive.connection_requests', 'race_group_id') IS NOT NULL
        ALTER TABLE archive.connection_requests DROP COLUMN race_group_id
    `);
  }
}
