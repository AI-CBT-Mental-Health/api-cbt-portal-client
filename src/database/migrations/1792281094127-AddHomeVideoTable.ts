import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tạo bảng `home_videos` — video giới thiệu trên landing.
 *
 * Bảng này quản lý video hiển thị ở `VideoPlayer` (HomePage). Có 3 provider:
 * upload (Cloudinary mp4/webm), youtube (watch URL → embed), vimeo
 * (vimeo.com/ID → embed). Hiện landing chỉ hiển thị 1 video, nhưng giữ
 * PK chuẩn (id nvarchar(64)) để sau này mở rộng slider/playlist dễ.
 */
export class AddHomeVideoTable1792281094127 implements MigrationInterface {
  name = 'AddHomeVideoTable1792281094127';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "home_videos" (` +
        `"id" nvarchar(64) NOT NULL, ` +
        `"created_at" datetime2 NOT NULL CONSTRAINT "DF_home_videos_created_at" DEFAULT getdate(), ` +
        `"updated_at" datetime2 NOT NULL CONSTRAINT "DF_home_videos_updated_at" DEFAULT getdate(), ` +
        `"deleted_at" datetime2, ` +
        `"title" nvarchar(255), ` +
        `"duration_label" nvarchar(100), ` +
        `"provider" nvarchar(16) NOT NULL, ` +
        `"src" nvarchar(500) NOT NULL, ` +
        `"poster" nvarchar(500) NOT NULL, ` +
        `"poster_public_id" nvarchar(200), ` +
        `"video_public_id" nvarchar(200), ` +
        `"published" bit NOT NULL CONSTRAINT "DF_home_videos_published" DEFAULT 1, ` +
        `CONSTRAINT "PK_home_videos" PRIMARY KEY ("id")` +
        `)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "home_videos"`);
  }
}