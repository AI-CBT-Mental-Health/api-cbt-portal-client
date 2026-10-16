/**
 * AddCreatorAndScopeToHandouts — them cot `created_by_id`, `scope`, `version`
 * cho bang `handout_definitions`.
 *
 * Ly do: truoc day handout schema (fields/validation) chi duoc BE seed san va
 * client hardcode fallback schema trong `cbt-portal-client/src/features/treatment/
 * domain/handouts.js` (THOUGHT_RECORD_SCHEMA, SOLVED_SCHEMA, RATING_MOODS_SCHEMA).
 * Theo yeu cau "bai tap phai do bac si tao, khong duoc hardcode", catalog
 * schema phai do counselor (hoac admin) tao qua API CRUD, luu tren server va
 * client chi load tu API.
 *
 * Cot moi:
 *  - `created_by_id` (FK users.id, NULL): NULL = global template do admin/seed.
 *    Co gia tri = counselor ca nhan (personal catalog, chi counselor do xem/sua).
 *  - `scope` nvarchar(16) NOT NULL DEFAULT 'global': 'global' (admin) hoac
 *    'personal' (counselor tu tao).
 *  - `version` int NOT NULL DEFAULT 1: so version, moi lan PUT tang len 1. Cho
 *    client optimistic lock khi counselor dong thoi sua (chua batgia buoc nhung
 *    de tranh data race). Mac dinh 1 de khong phai backfill.
 *  - `archived_at` datetime2 NULL: soft delete cho handout counselor (giu lai
 *    de cac submission cu van con tro den). Su dung cot `deleted_at` co san
 *    tu `AppBaseEntity` roi, them cot nay rieng cho catalog neu can tach
 *    "counselor xoa khoi danh sach nhung van giu submission". Hien tai dung
 *    `deleted_at` cua AppBaseEntity, KHONG them cot moi.
 *
 * Cac cot moi deu NULLABLE/DEFAULT nen khong can backfill.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCreatorAndScopeToHandouts1793000000000 implements MigrationInterface {
  name = 'AddCreatorAndScopeToHandouts1793000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // `created_by_id` co the NULL (global template do admin/seed tao).
    // Khong dat FK constraint vi cycle: users -> ... -> handout_definitions
    // hien khong co, nhung de rollback/down migration de dang hon neu khong co FK.
    await queryRunner.query(`
      ALTER TABLE handout_definitions
        ADD created_by_id nvarchar(64) NULL
    `);
    await queryRunner.query(`
      ALTER TABLE handout_definitions
        ADD scope nvarchar(16) NOT NULL CONSTRAINT "DF_handout_definitions_scope" DEFAULT 'global'
    `);
    await queryRunner.query(`
      ALTER TABLE handout_definitions
        ADD version int NOT NULL CONSTRAINT "DF_handout_definitions_version" DEFAULT 1
    `);
    // Index cho query filter theo scope + created_by_id (counselor list of mine).
    await queryRunner.query(`
      CREATE INDEX "IDX_handout_definitions_scope_creator"
        ON "handout_definitions" ("scope", "created_by_id")
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX "IDX_handout_definitions_scope_creator"
        ON "handout_definitions"
    `);
    await queryRunner.query(`ALTER TABLE handout_definitions DROP COLUMN version`);
    await queryRunner.query(`ALTER TABLE handout_definitions DROP COLUMN scope`);
    await queryRunner.query(`ALTER TABLE handout_definitions DROP COLUMN created_by_id`);
  }
}