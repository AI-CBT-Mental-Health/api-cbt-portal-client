/**
 * HomeVideo service — đọc video giới thiệu đang published trên landing.
 *
 * Landing hiện chỉ hiển thị 1 video → service luôn trả về 1 row duy nhất
 * (hoặc null nếu chưa cấu hình). Sau này muốn slider/playlist thì đổi sang
 * `findMany({ order: { createdAt: 'ASC' } })` và trả về mảng — FE đã sẵn sàng.
 *
 * Format response: `{ video: {...} | null }` (giữ envelope để FE có thể dùng
 * cùng pattern với các landing endpoint khác — `useHomeData.js` đã expect
 * `data.video`).
 *
 * ## Pha 2 — đã migrate sang Drizzle
 *
 * Trước đây nhận `DataSource` của TypeORM và dùng `QueryBuilder`. Nay nhận
 * `Db` (client Drizzle) và dùng query builder type-safe.
 *
 * ### Khác biệt API MSSQL so với Postgres
 *
 * | Postgres | MSSQL (Drizzle) | Ghi chú |
 * | -------- | ---------------- | ------- |
 * | `.limit(n)` | `.top(n)` | MSSQL dùng `TOP`; `.top()` phải gọi **trước** `.from()` |
 * | `.returning()` | `.output()` | MSSQL dùng `OUTPUT` clause; `.output()` gọi **trước** `.values()` (insert) hoặc **sau** `.where()` (update) |
 *
 * ### Quy ước thời gian
 *
 * Cột `datetime2` trong schema Drizzle khai báo `mode: 'string'` → giá trị
 * là **chuỗi ISO** (`2026-10-22T09:27:24.888Z`), không phải `Date`.
 *
 * - Ghi: bind chuỗi ISO → `mssql` driver ép sang `datetime2`.
 * - Đọc: driver trả `Date` → Drizzle `toISOString()` → chuỗi ISO.
 *
 * Round-trip nhất quán (đã verify bằng probe trên container MSSQL thật).
 * Container chạy ở UTC nên "UTC digits" của DB khớp với `toISOString()`.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';

import { type Db } from '../../../database/db.js';
import { homeVideos } from '../../../database/drizzle/schema.js';
import { normalizeVideoUrl, type HomeVideoProvider } from './videoUrl.js';

/** Row của bảng `home_videos` theo kiểu Drizzle sinh ra. */
type HomeVideoRow = typeof homeVideos.$inferSelect;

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
  constructor(private readonly db: Db) {}

  /**
   * Trả về video đang published trên landing. Nếu DB có nhiều row (do lỗi
   * seed hoặc admin tạo nhiều) thì lấy row mới nhất theo `updated_at`.
   */
  async getPublished(): Promise<HomeVideoDto | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(homeVideos)
      .where(and(eq(homeVideos.published, true), isNull(homeVideos.deletedAt)))
      .orderBy(desc(homeVideos.updatedAt));
    const row = rows[0];
    return row ? toDto(row) : null;
  }

  /** Admin: lấy row hiện tại (bất kể published/soft-delete) — cho form edit. */
  async getForAdmin(): Promise<HomeVideoDto | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(homeVideos)
      .orderBy(desc(homeVideos.updatedAt));
    const row = rows[0];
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
      const existing = await this.findById(input.id);
      if (existing) {
        return this.updateById(existing.id, input);
      }
      // Không tìm thấy → tạo mới với id do admin truyền (giữ nguyên id).
      return this.insertNew(input.id, input);
    }

    // 2. Không truyền id → tìm row hiện tại (bất kể soft-delete) để upsert.
    const existing = await this.findLatest();
    if (existing) {
      return this.updateById(existing.id, input);
    }

    // 3. Chưa có row nào → tạo mới với id sinh ra.
    return this.insertNew(newVideoId(), input);
  }

  /** Admin: soft-delete row hiện tại (nếu có). */
  async softDeleteCurrent(): Promise<{ deleted: boolean; id: string | null }> {
    const existing = await this.findLatest();
    if (!existing) return { deleted: false, id: null };

    const updatedAt = nowString();
    await this.db
      .update(homeVideos)
      .set({
        deletedAt: updatedAt,
        published: false,
        updatedAt,
      })
      .where(eq(homeVideos.id, existing.id));

    return { deleted: true, id: existing.id };
  }

  /**
   * Tìm row theo id — bao gồm cả row đã soft-delete.
   *
   * TypeORM `findOne({ withDeleted: true })` trả về cả row đã xoá mềm; Drizzle
   * không có khái niệm đó nên ta bỏ `deleted_at IS NULL` khỏi `WHERE`.
   */
  private async findById(id: string): Promise<HomeVideoRow | undefined> {
    const rows = await this.db
      .select()
      .top(1)
      .from(homeVideos)
      .where(eq(homeVideos.id, id));
    return rows[0];
  }

  /** Row mới nhất theo `updated_at` — kể cả row đã soft-delete. */
  private async findLatest(): Promise<HomeVideoRow | undefined> {
    const rows = await this.db
      .select()
      .top(1)
      .from(homeVideos)
      .orderBy(desc(homeVideos.updatedAt));
    return rows[0];
  }

  /** Update row đã tồn tại, đồng thời khôi phục nếu đang soft-delete. */
  private async updateById(
    id: string,
    input: HomeVideoUpsertInput,
  ): Promise<HomeVideoDto> {
    const rows = await this.db
      .update(homeVideos)
      .set({
        title: input.title,
        durationLabel: input.durationLabel,
        provider: input.provider,
        src: input.src,
        poster: input.poster,
        posterPublicId: input.posterPublicId,
        videoPublicId: input.videoPublicId,
        published: input.published,
        // Khôi phục nếu đã soft-delete.
        deletedAt: null,
        updatedAt: nowString(),
      })
      .where(eq(homeVideos.id, id))
      .output();

    const row = rows[0];
    if (!row) {
      // Race: row bị xoá cứng giữa lúc đọc và lúc update.
      throw new Error(`[home-videos] Khong tim thay row id=${id} de cap nhat`);
    }
    return toDto(row);
  }

  /** Insert row mới với id xác định trước. */
  private async insertNew(
    id: string,
    input: HomeVideoUpsertInput,
  ): Promise<HomeVideoDto> {
    const createdAt = nowString();
    const rows = await this.db
      .insert(homeVideos)
      .output()
      .values({
        id,
        title: input.title,
        durationLabel: input.durationLabel,
        provider: input.provider,
        src: input.src,
        poster: input.poster,
        posterPublicId: input.posterPublicId,
        videoPublicId: input.videoPublicId,
        published: input.published,
        deletedAt: null,
        createdAt,
        updatedAt: createdAt,
      });

    const row = rows[0];
    if (!row) {
      throw new Error('[home-videos] INSERT khong tra ve row');
    }
    return toDto(row);
  }
}

/** Payload của `upsert()` — không kèm `id` (do service tự quyết). */
type HomeVideoUpsertInput = {
  title: string | null;
  durationLabel: string | null;
  provider: HomeVideoProvider;
  src: string;
  poster: string;
  posterPublicId: string | null;
  videoPublicId: string | null;
  published: boolean;
};

/**
 * MSSQL `datetime2` với `mode: 'string'` nhận chuỗi ISO làm bind param.
 *
 * `new Date().toISOString()` sinh `2026-10-22T06:30:43.123Z` — mssql driver
 * parse được và ép sang datetime2. Dùng `toISOString()` thay vì
 * `Date` thô để giữ đúng phong cách với các giá trị `drizzle-kit pull` sinh.
 */
function nowString(): string {
  return new Date().toISOString();
}

/** ID cho row mới — giữ prefix `hv-` cho đồng nhất với seed hiện có. */
function newVideoId(): string {
  return `hv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function toDto(row: HomeVideoRow): HomeVideoDto {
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
