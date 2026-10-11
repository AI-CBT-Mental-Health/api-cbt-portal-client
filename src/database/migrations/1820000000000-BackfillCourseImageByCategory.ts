/**
 * BackfillCourseImageByCategory — set lại `image` + `image_public_id` cho
 * 4 khoá học seed theo từng category, trỏ tới các placeholder SVG đã
 * được upload lên Cloudinary ở tool `tools/upload-missing-placeholders.mjs`.
 *
 * Lý do: seed ban đầu trỏ cả 4 khoá học về cùng một URL
 * `mind-portal/seed/courses/course-placeholder` (không có suffix category)
 * nhưng asset đó không tồn tại trên Cloudinary → 404 trên landing +
 * trang admin. Migration này cập nhật theo category:
 *   - Trầm cảm  → -depression
 *   - Lo âu     → -anxiety
 *   - Mất ngủ   → -sleep
 *   - Căng thẳng → -stress
 *   - khác      → -default
 *
 * Idempotent: chỉ update những row đang trỏ về `.../courses/course-placeholder`
 * (không có suffix) hoặc `image IS NULL`.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class BackfillCourseImageByCategory1820000000000
  implements MigrationInterface
{
  name = 'BackfillCourseImageByCategory1820000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const CLOUD_BASE =
      'https://res.cloudinary.com/dywxcpl2v/image/upload/f_auto,q_auto';
    const FOLDER = 'mind-portal/seed/courses';

    // Idempotent: 2 lần chạy liên tiếp đều cho cùng kết quả. Dùng
    // `imagePublicId IS NULL` làm điều kiện thay vì pattern `image LIKE ...`
    // vì revert không reset data, các row đã set sẽ có publicId != null → skip
    // ở lần re-run → không update lại.

    const cases: Array<{ pattern: string; publicId: string }> = [
      // Trầm cảm → depression
      { pattern: 'Trầm cảm', publicId: 'course-placeholder-depression' },
      // Lo âu → anxiety
      { pattern: 'Lo âu', publicId: 'course-placeholder-anxiety' },
      { pattern: 'Lo lắng', publicId: 'course-placeholder-anxiety' },
      // Mất ngủ → sleep
      { pattern: 'Mất ngủ', publicId: 'course-placeholder-sleep' },
      { pattern: 'Giấc ngủ', publicId: 'course-placeholder-sleep' },
      // Căng thẳng → stress
      { pattern: 'Căng thẳng', publicId: 'course-placeholder-stress' },
      { pattern: 'Stress', publicId: 'course-placeholder-stress' },
    ];

    for (const c of cases) {
      const url = `${CLOUD_BASE}/${FOLDER}/${c.publicId}`;
      const pid = `${FOLDER}/${c.publicId}`;
      // Escape dấu ' trong pattern (Trầm cảm) bằng cách nhân đôi.
      const safePattern = c.pattern.replace(/'/g, "''");
      await queryRunner.query(
        `UPDATE courses
            SET image = '${url}',
                image_public_id = '${pid}'
          WHERE image_public_id IS NULL
            AND category LIKE N'%${safePattern}%'`,
      );
    }

    // Catch-up: mọi row còn NULL → set về default.
    const defaultUrl = `${CLOUD_BASE}/${FOLDER}/course-placeholder-default`;
    const defaultPid = `${FOLDER}/course-placeholder-default`;
    await queryRunner.query(
      `UPDATE courses
          SET image = '${defaultUrl}',
              image_public_id = '${defaultPid}'
        WHERE image_public_id IS NULL`,
    );
  }

  async down(_queryRunner: QueryRunner): Promise<void> {
    // Không rollback — sẽ làm hỏng UI nếu user chạy down.
  }
}
