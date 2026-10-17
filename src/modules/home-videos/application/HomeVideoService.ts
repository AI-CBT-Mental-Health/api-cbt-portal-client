/**
 * HomeVideo service — đọc video giới thiệu đang published trên landing.
 *
 * Landing hiện chỉ hiển thị 1 video → service luôn trả về 1 row duy nhất
 * (hoặc null nếu chưa cấu hình). Sau này muốn slider/playlist thì đổi sang
 * `find({ order: { createdAt: 'ASC' } })` và trả về mảng — FE đã sẵn sàng.
 *
 * Format response: `{ video: {...} | null }` (giữ envelope để FE có thể dùng
 * cùng pattern với các landing endpoint khác — `useHomeData.js` đã expect
 * `data.video`).
 */
import type { DataSource, Repository } from 'typeorm';

import { HomeVideo } from '../../../database/entities/HomeVideo.js';
import { normalizeVideoUrl, type HomeVideoProvider } from './videoUrl.js';

export interface HomeVideoDto {
  id: string;
  title: string | null;
  durationLabel: string | null;
  provider: HomeVideoProvider;
  /** URL gốc admin nhập — chỉ dùng cho debug, KHÔNG nhúng vào iframe. */
  src: string;
  /** URL đã chuẩn hoá — paste thẳng vào `<iframe src>` an toàn. */
  embedUrl: string;
  poster: string;
  posterPublicId: string | null;
  videoPublicId: string | null;
  published: boolean;
}

export class HomeVideoService {
  private readonly repo: Repository<HomeVideo>;

  constructor(private readonly dataSource: DataSource) {
    this.repo = dataSource.getRepository(HomeVideo);
  }

  /**
   * Trả về video đang published trên landing. Nếu DB có nhiều row (do lỗi
   * seed hoặc admin tạo nhiều) thì lấy row mới nhất theo `updated_at`.
   */
  async getPublished(): Promise<HomeVideoDto | null> {
    const row = await this.repo
      .createQueryBuilder('v')
      .where('v.published = :published', { published: true })
      .andWhere('v.deleted_at IS NULL')
      .orderBy('v.updated_at', 'DESC')
      .getOne();
    return row ? toDto(row) : null;
  }

  /** Admin: lấy row hiện tại (bất kể published/soft-delete) — cho form edit. */
  async getForAdmin(): Promise<HomeVideoDto | null> {
    const row = await this.repo
      .createQueryBuilder('v')
      .orderBy('v.updated_at', 'DESC')
      .getOne();
    return row ? toDto(row) : null;
  }

  /**
   * Admin: tạo hoặc cập nhật video. Vì landing chỉ hiển thị 1 video nên
   * upsert theo `published=true` đầu tiên, hoặc tạo mới nếu chưa có.
   *
   * @param input Normalized payload đã validate bằng Zod.
   * @returns row sau khi save.
   */
  async upsert(input: {
    id?: string;
    title: string | null;
    durationLabel: string | null;
    provider: HomeVideoProvider;
    src: string;
    poster: string;
    posterPublicId: string | null;
    videoPublicId: string | null;
    published: boolean;
  }): Promise<HomeVideoDto> {
    // 1. Nếu admin truyền id → cập nhật row đó (kể cả soft-delete để khôi phục).
    if (typeof input.id === 'string' && input.id.length > 0) {
      const existing = await this.repo.findOne({
        where: { id: input.id },
        withDeleted: true,
      });
      if (!existing) {
        // Không tìm thấy → tạo mới với id do admin truyền (giữ nguyên id).
        const created = this.repo.create({
          id: input.id,
          ...input,
          deletedAt: null,
        });
        const saved = await this.repo.save(created);
        return toDto(saved);
      }
      existing.title = input.title;
      existing.durationLabel = input.durationLabel;
      existing.provider = input.provider;
      existing.src = input.src;
      existing.poster = input.poster;
      existing.posterPublicId = input.posterPublicId;
      existing.videoPublicId = input.videoPublicId;
      existing.published = input.published;
      existing.deletedAt = null; // Khôi phục nếu đã soft-delete.
      const saved = await this.repo.save(existing);
      return toDto(saved);
    }

    // 2. Không truyền id → tìm row hiện tại đang published hoặc soft-delete để upsert.
    const existing = await this.repo.findOne({
      where: {},
      order: { updatedAt: 'DESC' },
      withDeleted: true,
    });
    if (existing) {
      existing.title = input.title;
      existing.durationLabel = input.durationLabel;
      existing.provider = input.provider;
      existing.src = input.src;
      existing.poster = input.poster;
      existing.posterPublicId = input.posterPublicId;
      existing.videoPublicId = input.videoPublicId;
      existing.published = input.published;
      existing.deletedAt = null;
      const saved = await this.repo.save(existing);
      return toDto(saved);
    }

    // 3. Chưa có row nào → tạo mới.
    const id = `hv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    // Lưu ý: `id` đặt SAU spread `...input` để tránh trường hợp `input`
    // chứa field `id` (vd từ caller admin truyền nhầm) ghi đè lên id mới.
    const created = this.repo.create({
      ...input,
      id,
      deletedAt: null,
    });
    const saved = await this.repo.save(created);
    return toDto(saved);
  }

  /** Admin: soft-delete row hiện tại (nếu có). */
  async softDeleteCurrent(): Promise<{ deleted: boolean; id: string | null }> {
    const existing = await this.repo.findOne({
      where: {},
      order: { updatedAt: 'DESC' },
    });
    if (!existing) return { deleted: false, id: null };
    existing.deletedAt = new Date();
    existing.published = false;
    await this.repo.save(existing);
    return { deleted: true, id: existing.id };
  }
}

function toDto(row: HomeVideo): HomeVideoDto {
  const provider = row.provider as HomeVideoProvider;
  const normalized = normalizeVideoUrl(provider, row.src);
  // Nếu URL trong DB đã hỏng (vd admin paste URL không đúng format) → fallback
  // về `src` gốc để trang không crash, nhưng FE sẽ hiển thị poster + "video không khả dụng".
  const embedUrl = normalized?.embedUrl ?? row.src;
  return {
    id: row.id,
    title: row.title,
    durationLabel: row.durationLabel,
    provider,
    src: row.src,
    embedUrl,
    poster: row.poster,
    posterPublicId: row.posterPublicId,
    videoPublicId: row.videoPublicId,
    published: row.published,
  };
}