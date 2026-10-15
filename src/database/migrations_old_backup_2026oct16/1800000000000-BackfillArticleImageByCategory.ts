/**
 * BackfillArticleImageByCategory — set lai `image` + `image_public_id` cho
 * 12 bai viet seed theo tung category, tro toi cac placeholder SVG da duoc
 * upload len Cloudinary o Phase 0 (`upload-missing-placeholders.mjs`).
 *
 * Ly do: seed ban dau tro ca 12 bai ve cung mot URL
 * `mind-portal/seed/articles/article-placeholder` nhung asset do khong ton tai
 * tren Cloudinary → 404. Migration nay thay bang per-category publicId:
 *   - Trầm cảm / Tuổi teen / Sau sinh → -depression
 *   - Lo âu / Khủng hoảng            → -anxiety
 *   - Mất ngủ                         → -sleep
 *   - Căng thẳng                      → -stress
 *   - Hỗ trợ gia đình / Cộng đồng    → -relationships
 *   - Mindfulness                     → -mindfulness
 *   - CBT / khac                      → -default
 *
 * Idempotent: chi update nhung row dang tro ve `.../article-placeholder`
 * (khong co suffix category) hoac `image IS NULL`.
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class BackfillArticleImageByCategory1800000000000
  implements MigrationInterface
{
  name = 'BackfillArticleImageByCategory1800000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Cloudinary delivery URL pattern giong FE dang dung.
    // Tat ca gia tri duoc inline (khong dung @p0) vi mssql tedious tra
    // loi "Must declare the scalar variable @p0" khi truyen array param.
    // Chi chua chuoi tinh (khong lay tu user input) nen khong co SQLi risk.
    const CLOUD_BASE =
      'https://res.cloudinary.com/dywxcpl2v/image/upload/f_auto,q_auto';
    const FOLDER = 'mind-portal/seed/articles';

    // Catch-up: bat ky row nao hien con tro ve `.../article-placeholder` (khong
    // co suffix) → set ve default. Day la fallback an toan cho category chua
    // match o tren.
    const defaultUrl = `${CLOUD_BASE}/${FOLDER}/article-placeholder-default`;
    const defaultPid = `${FOLDER}/article-placeholder-default`;
    await queryRunner.query(
      `UPDATE articles
          SET image = '${defaultUrl}',
              image_public_id = '${defaultPid}'
        WHERE image LIKE '%/seed/articles/article-placeholder%'`,
    );

    // Set per-category theo LIKE (case-insensitive SQL Server default).
    const cases: Array<{ pattern: string; publicId: string }> = [
      // Trầm cảm + Tuổi teen + Sau sinh → depression
      { pattern: 'Trầm cảm', publicId: 'article-placeholder-depression' },
      { pattern: 'Tuổi teen', publicId: 'article-placeholder-depression' },
      { pattern: 'Sau sinh', publicId: 'article-placeholder-depression' },
      // Lo âu + Khủng hoảng → anxiety
      { pattern: 'Lo âu', publicId: 'article-placeholder-anxiety' },
      { pattern: 'Lo lắng', publicId: 'article-placeholder-anxiety' },
      { pattern: 'Khủng hoảng', publicId: 'article-placeholder-anxiety' },
      // Mất ngủ → sleep
      { pattern: 'Mất ngủ', publicId: 'article-placeholder-sleep' },
      { pattern: 'Giấc ngủ', publicId: 'article-placeholder-sleep' },
      // Căng thẳng → stress
      { pattern: 'Căng thẳng', publicId: 'article-placeholder-stress' },
      // Hỗ trợ gia đình + Cộng đồng → relationships
      { pattern: 'Hỗ trợ gia đình', publicId: 'article-placeholder-relationships' },
      { pattern: 'Cộng đồng', publicId: 'article-placeholder-relationships' },
      // Mindfulness → mindfulness
      { pattern: 'Mindfulness', publicId: 'article-placeholder-mindfulness' },
      { pattern: 'Chánh niệm', publicId: 'article-placeholder-mindfulness' },
    ];

    for (const c of cases) {
      const url = `${CLOUD_BASE}/${FOLDER}/${c.publicId}`;
      const pid = `${FOLDER}/${c.publicId}`;
      // Escape dau ' trong pattern (Trầm cảm, Khủng hoảng) bang cach nhan doi.
      const safePattern = c.pattern.replace(/'/g, "''");
      await queryRunner.query(
        `UPDATE articles
            SET image = '${url}',
                image_public_id = '${pid}'
          WHERE (image LIKE '%/seed/articles/article-placeholder%' OR image IS NULL)
            AND category LIKE N'%${safePattern}%'`,
      );
    }
  }

  async down(_queryRunner: QueryRunner): Promise<void> {
    // Khong rollback — se lam hong UI neu nguoi dung chay down.
  }
}
