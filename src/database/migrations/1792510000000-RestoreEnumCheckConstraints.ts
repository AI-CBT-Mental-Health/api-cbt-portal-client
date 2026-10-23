/**
 * Khôi phục 36 CHECK constraint enum + miền số đã mất trong migration.
 *
 * ## Bối cảnh
 *
 * Migration `1700000000000-InitialSchema.ts` (đã bị xoá ở commit `649176a`)
 * khai báo 36 CHECK constraint trên 27 bảng. Khi viết lại migration thành
 * `1792280024050-migrationV1.ts`, các constraint đó bị rơi mất hoàn toàn —
 * DB hiện tại có **0 CHECK constraint** trong `sys.check_constraints`.
 *
 * Hệ quả: các cột enum (`users.role`, `quiz_assignments.status`, …) không
 * còn ràng buộc gì ở tầng DB. Entity khai báo union type nhưng ghi
 * `'khong-hop-le'` vào `users.role` vẫn được chấp nhận. Test
 * `tests/unit/enum-constraints.test.ts` cũng vỡ vì đọc file migration đã
 * bị xoá (ENOENT).
 *
 * ## Cách khôi phục
 *
 * 1. `src/database/enum-registry.ts` là source-of-truth duy nhất — khai báo
 *    tên constraint, bảng, cột và tập giá trị.
 * 2. Migration này đọc registry rồi `ALTER TABLE ... WITH NOCHECK ADD
 *    CONSTRAINT` cho từng cái.
 *
 * `WITH NOCHECK` chỉ bỏ qua việc validate các dòng **đang tồn tại**; ràng
 * buộc vẫn có hiệu lực cho mọi `INSERT`/`UPDATE` sau này. Đây là chủ ý:
 * validate toàn bộ bảng lớn sẽ chậm, và dữ liệu seed cũ có thể chứa giá trị
 * lệch — ta không muốn migration fail vì dữ liệu.
 *
 * Migration là **idempotent**: constraint đã tồn tại thì bỏ qua.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { ENUM_CHECKS, RANGE_CHECKS, enumCheckSql, rangeCheckSql } from '../enum-registry.js';

export class RestoreEnumCheckConstraints1792510000000 implements MigrationInterface {
  name = 'RestoreEnumCheckConstraints1792510000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Lấy danh sách constraint đang tồn tại trong DB để skip idempotent.
    const existing = new Set<string>();
    const rows = (await queryRunner.query(`
      SELECT cc.name
      FROM sys.check_constraints cc
      INNER JOIN sys.tables t ON cc.parent_object_id = t.object_id
      INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
      WHERE s.name = 'dbo'
    `)) as { name: string }[];
    for (const row of rows) {
      existing.add(row.name);
    }

    let applied = 0;
    let skipped = 0;

    for (const check of ENUM_CHECKS) {
      if (existing.has(check.constraint)) {
        skipped += 1;
        continue;
      }
      await queryRunner.query(enumCheckSql(check));
      applied += 1;
    }

    for (const check of RANGE_CHECKS) {
      if (existing.has(check.constraint)) {
        skipped += 1;
        continue;
      }
      await queryRunner.query(rangeCheckSql(check));
      applied += 1;
    }

    // eslint-disable-next-line no-console
    console.log(
      `[migration] RestoreEnumCheckConstraints: applied ${applied}, skipped ${skipped}`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Gỡ đúng các constraint do migration này tạo — theo thứ tự ngược.
    for (const check of [...RANGE_CHECKS].reverse()) {
      await queryRunner.query(
        `ALTER TABLE [${check.table}] DROP CONSTRAINT IF EXISTS [${check.constraint}]`,
      );
    }
    for (const check of [...ENUM_CHECKS].reverse()) {
      await queryRunner.query(
        `ALTER TABLE [${check.table}] DROP CONSTRAINT IF EXISTS [${check.constraint}]`,
      );
    }
  }
}
