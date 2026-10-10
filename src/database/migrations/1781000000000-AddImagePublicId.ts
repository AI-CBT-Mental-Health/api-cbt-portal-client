/**
 * AddImagePublicId — them cot `image_public_id` cho 5 entity co anh.
 *
 * Ly do: cot `avatar`/`image`/`logo` dang luu URL day du (Cloudinary hoac legacy
 * `/assets/...`). De xoa/rotate asset ma khong phai parse URL, luu them
 * publicId (vd `avatars/1739-abc-ts-ha`) de goi Cloudinary destroy truc tiep.
 *
 * Cot moi la NULLABLE de khong phai backfill du lieu cu (publicId chi can
 * khi upload moi).
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddImagePublicId1781000000000 implements MigrationInterface {
  name = 'AddImagePublicId1781000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // SQL Server dung `ADD` (khong phai `ADD COLUMN`).
    await queryRunner.query(`
      ALTER TABLE users
        ADD image_public_id nvarchar(200) NULL
    `);
    await queryRunner.query(`
      ALTER TABLE articles
        ADD image_public_id nvarchar(200) NULL
    `);
    await queryRunner.query(`
      ALTER TABLE courses
        ADD image_public_id nvarchar(200) NULL
    `);
    await queryRunner.query(`
      ALTER TABLE testimonials
        ADD image_public_id nvarchar(200) NULL
    `);
    await queryRunner.query(`
      ALTER TABLE partners
        ADD image_public_id nvarchar(200) NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE partners DROP COLUMN image_public_id`);
    await queryRunner.query(`ALTER TABLE testimonials DROP COLUMN image_public_id`);
    await queryRunner.query(`ALTER TABLE courses DROP COLUMN image_public_id`);
    await queryRunner.query(`ALTER TABLE articles DROP COLUMN image_public_id`);
    await queryRunner.query(`ALTER TABLE users DROP COLUMN image_public_id`);
  }
}
