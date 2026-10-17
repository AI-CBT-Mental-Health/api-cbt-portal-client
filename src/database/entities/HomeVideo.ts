import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from './AppBaseEntity.js';

/**
 * Video giới thiệu trên landing (`VideoPlayer` ở HomePage).
 *
 * Hiện tại landing chỉ hiển thị 1 video duy nhất — bảng chỉ cần 1 row
 * `published=true` để FE đọc. Tuy nhiên vẫn giữ `id` PK cho tương thích
 * với pattern chuẩn của các entity content khác (sau này muốn slider/playlist
 * thì chỉ cần bỏ `LIMIT 1` ở route public).
 *
 * Có 2 nguồn video:
 *  - `provider='upload'`  → `src` là URL Cloudinary (mp4/webm), render `<video>`.
 *  - `provider='youtube'` → `src` là URL YouTube gốc (watch?v= hoặc youtu.be/),
 *                           server sẽ convert sang embed URL khi trả về.
 *  - `provider='vimeo'`   → `src` là URL Vimeo gốc, server convert sang embed URL.
 *
 * `poster` là URL ảnh thumbnail hiển thị trước khi play (cả 3 provider đều dùng).
 *
 * Lưu ý bảo mật:
 *  - KHÔNG chấp nhận raw HTML/iframe trong `src`. Khi render phía FE, luôn dùng
 *    embed URL chuẩn do server sinh ra (`embedUrl` ở response). Không bao giờ
 *    dùng `src` gốc làm `src` của iframe.
 */
@Entity('home_videos')
export class HomeVideo extends AppBaseEntity {
  /**
   * Tiêu đề hiển thị phía dưới thumbnail. Không bắt buộc — nếu rỗng thì FE
   * ẩn caption.
   */
  @Column({ type: 'nvarchar', length: 255, nullable: true })
  title!: string | null;

  /**
   * Mô tả phụ (vd "3:24 phút"). Optional, hiển thị phía trên title.
   */
  @Column({ type: 'nvarchar', length: 100, nullable: true })
  durationLabel!: string | null;

  /** Nguồn video: 'upload' | 'youtube' | 'vimeo'. */
  @Column({ type: 'nvarchar', length: 16 })
  provider!: 'upload' | 'youtube' | 'vimeo';

  /**
   * URL gốc tuỳ provider:
   *  - upload: Cloudinary secure_url
   *  - youtube: https://www.youtube.com/watch?v=ID hoặc https://youtu.be/ID
   *  - vimeo: https://vimeo.com/<id>
   *
   * Server convert sang embed URL khi trả về response.
   */
  @Column({ type: 'nvarchar', length: 500 })
  src!: string;

  /**
   * URL ảnh thumbnail. Có thể là Cloudinary upload hoặc URL external.
   * Với YouTube, có thể dùng https://img.youtube.com/vi/<ID>/maxresdefault.jpg.
   */
  @Column({ type: 'nvarchar', length: 500 })
  poster!: string;

  /**
   * Cloudinary publicId cho poster (optional, dùng để xoá asset khi admin
   * xoá/sửa video). Với provider YouTube/Vimeo dùng URL external thì NULL.
   */
  @Column({ name: 'poster_public_id', type: 'nvarchar', length: 200, nullable: true })
  posterPublicId!: string | null;

  /** Cloudinary publicId cho video upload (optional). */
  @Column({ name: 'video_public_id', type: 'nvarchar', length: 200, nullable: true })
  videoPublicId!: string | null;

  /** Có hiển thị trên landing hay không. */
  @Column({ type: 'bit', default: true })
  published!: boolean;
}