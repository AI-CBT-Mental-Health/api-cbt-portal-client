/**
 * AddTypeToPartners — thêm cột `type` cho bảng `partners`.
 *
 * Lý do: TrustBadges ở FE (`cbt-portal-client/src/components/ui/trust-badges.jsx`)
 * đang render `{p.type === 'government' && 'Chính phủ'}` v.v. nhưng cột này
 * chưa tồn tại trong schema BE → type label bị trống trên landing + admin.
 * Migration này thêm cột + CHECK constraint mô phỏng enum (SQL Server không
 * có native enum), default `association` cho tương thích ngược với data đã seed.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTypeToPartners1810000000000 implements MigrationInterface {
  name = 'AddTypeToPartners1810000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE partners
        ADD type nvarchar(50) NULL
          CONSTRAINT DF_partners_type DEFAULT 'association'
    `);
    await queryRunner.query(`
      ALTER TABLE partners
        ADD CONSTRAINT CK_partners_type
          CHECK (type IN ('government','international','academic','association'))
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE partners DROP CONSTRAINT IF EXISTS CK_partners_type
    `);
    await queryRunner.query(`
      ALTER TABLE partners DROP COLUMN IF EXISTS type
    `);
  }
}
