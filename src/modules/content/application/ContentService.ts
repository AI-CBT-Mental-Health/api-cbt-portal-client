/**
 * Content service — đọc nội dung public (marketing) bằng Drizzle.
 *
 * ## Vì sao cần registry map tên bảng → table object
 *
 * Bản TypeORM gọi `dataSource.getRepository(table)` với **tên bảng là chuỗi**
 * (`'faq'`, `'articles'`, …). Drizzle **không** có khái niệm repository theo
 * tên — mọi query phải truyền **table object** đã import từ schema.
 *
 * Nếu cứ truyền chuỗi thì `db.select().from('faq')` không tồn tại và mọi
 * endpoint public sẽ 500. Vì vậy ta dựng registry `CONTENT_TABLES` ánh xạ
 * tên bảng → table object, và service **tra registry** thay vì nhận chuỗi
 * tùy ý.
 *
 * Đây cũng là lợi ích bảo mật: danh sách table hợp lệ là **allowlist đóng**,
 * nên không thể dùng tên bảng tùy ý để đọc bảng ngoài ý muốn (vd đọc
 * `refresh_tokens` qua endpoint public).
 *
 * ## Tên cột trả về cho client: GIỮ NGUYÊN
 *
 * TypeORM trả key là **tên property trên entity** (camelCase, vd `readTime`);
 * Drizzle trả key là **tên property trong schema**, mà schema được sinh bởi
 * `drizzle-kit pull` với camelCase đã map sẵn (`readTime` → cột `read_time`).
 * Vì vậy key khớp 1-1 — route chỉ cần đổi nguồn dữ liệu, **không** phải map
 * lại key.
 *
 * ## Hành vi TypeORM phải giữ khi chuyển sang Drizzle
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `@DeleteDateColumn` tự thêm `deleted_at IS NULL` | `isNull(deletedAt)` **tường minh** ở mọi query đọc |
 * | `getRepository('tên_bảng')` linh hoạt theo chuỗi | registry `CONTENT_TABLES` (allowlist đóng) |
 * | `find({ order: { position: 'ASC' } })` | `orderBy(asc(table.position))` — chỉ khi bảng có cột `position` |
 *
 * ## Vì sao không generic hoá kiểu row
 *
 * `ContentRow` là `Record<string, unknown>` cố ý: 9 bảng có 9 shape khác
 * nhau, và route đã tự khai báo DTO của mình (`TestimonialDto`,
 * `HowItWorksStepDto`). Generic `<TItem>` ở `list()` giữ **hợp đồng** với
 * bản TypeORM để không phải sửa call site, còn runtime thì trả row thô.
 */
import { and, asc, count, eq, isNull, type SQL } from 'drizzle-orm';

import { type Db } from '../../../database/db.js';
import {
  articles,
  crisisResources,
  faq,
  handoutDefinitions,
  howItWorks,
  partners,
  platformStats,
  testimonials,
} from '../../../database/drizzle/schema.js';

export type ResourceEnvelope<TKey extends string, TItem> = Record<TKey, TItem[]>;

/** Bảng public có cột `position` → sắp xếp tăng dần khi trả về. */
const POSITION_TABLES: ReadonlySet<string> = new Set(['faq', 'how_it_works']);

/**
 * Allowlist bảng public được phép đọc.
 *
 * Phase E: bảng `courses` (marketing landing) đã được gộp vào
 * `treatment_curricula` (`is_listing = 1`), nên không còn entry riêng — landing
 * đọc qua route riêng `/courses` trong `content.routes.ts`.
 *
 * Dùng `as const` để giữ literal type từng bảng, nhờ đó `list()` suy ra
 * được kiểu row cụ thể khi caller truyền tên bảng hợp lệ — không cần `any`.
 */
const CONTENT_TABLES = {
  articles,
  faq,
  how_it_works: howItWorks,
  handouts: handoutDefinitions,
  partners,
  testimonials,
  platform_stats: platformStats,
  crisis_resources: crisisResources,
} as const;

/** Union các kiểu table trong allowlist — `select().from()` nhận giá trị này. */
type ContentTable = (typeof CONTENT_TABLES)[keyof typeof CONTENT_TABLES];

/** Tên bảng hợp lệ — dùng cho validate đầu vào ở route. */
export const CONTENT_TABLE_NAMES = Object.keys(CONTENT_TABLES) as ReadonlyArray<
  keyof typeof CONTENT_TABLES
>;

/**
 * Kiểu union của tên bảng trong allowlist.
 *
 * Route dùng kiểu này làm ràng buộc generic để sai tên bảng bị TS **báo lỗi
 * compile** thay vì nổ 500 lúc chạy (đã xảy ra với `handout_definitions`).
 */
export type ContentTableName = keyof typeof CONTENT_TABLES;

/**
 * Bảng có cột `position` không — quyết định có `ORDER BY` hay không.
 *
 * Tách riêng khỏi `POSITION_TABLES` vì đây là **metadata runtime** dùng
 * trong service, còn `POSITION_TABLES` là allowlist tên (là hằng để đọc).
 */
export function hasPositionColumn(tableName: string): boolean {
  return POSITION_TABLES.has(tableName);
}

export class ContentService {
  constructor(private readonly db: Db) {}

  /**
   * Đọc 1 resource theo tên bảng, trả về `{ [key]: rows }`.
   *
   * @param table - tên bảng trong allowlist `CONTENT_TABLES`.
   * @param key - tên envelope trả về, khoá client đang đọc (vd `'faqs'`).
   * @param options.order - thứ tự tuỳ chọn. Bảng có `position` mà caller
   *   **không** truyền `order` thì tự `ORDER BY position ASC` — trước đây FE
   *   tự sort sau khi gọi service, nhưng để mọi consumer (kể cả cache,
   *   landing đọc thẳng API) đều nhận đúng thứ tự thì sort tại đây.
   *
   * @throws 500 (không phải 404) nếu `table` không có trong allowlist — đây
   *   là lỗi lập trình (route gọi sai tên), không phải lỗi người dùng.
   */
  async list<TTable extends ContentTableName, TKey extends string, TItem>(
    table: TTable,
    key: TKey,
    options: { order?: SQL; where?: SQL } = {},
  ): Promise<ResourceEnvelope<TKey, TItem>> {
    const resolved = this.resolve(table);

    const conditions: SQL[] = [];
    // `@DeleteDateColumn` của TypeORM tự lọc soft-delete; Drizzle không có
    // khái niệm đó nên phải thêm tường minh — nếu không nội dung đã xoá
    // vẫn hiện trên landing.
    conditions.push(isNull(resolved.deletedAt));
    if (options.where) conditions.push(options.where);

    const orderBy = options.order ?? this.defaultOrder(table, resolved);

    const query = orderBy
      ? this.db
          .select()
          .from(resolved)
          .where(and(...conditions))
          .orderBy(orderBy)
      : this.db
          .select()
          .from(resolved)
          .where(and(...conditions));

    const rows = (await query) as ContentRow[];
    return { [key]: rows } as ResourceEnvelope<TKey, TItem>;
  }

  async listPage<TKey extends string>(
    table: ContentTableName,
    key: TKey,
    page: number,
    limit: number,
    published = false,
  ): Promise<
    ResourceEnvelope<TKey, ContentRow> & {
      total: number;
      page: number;
      limit: number;
      hasMore: boolean;
    }
  > {
    const resolved = this.resolve(table);
    const where = and(
      isNull(resolved.deletedAt),
      published && table === 'articles' ? eq(articles.published, true) : undefined,
    );
    const [rows, totals] = await Promise.all([
      this.db
        .select()
        .from(resolved)
        .where(where)
        .orderBy(
          ...(this.defaultOrder(table, resolved)
            ? [this.defaultOrder(table, resolved)!, asc(resolved.id)]
            : [asc(resolved.id)]),
        )
        .offset((page - 1) * limit)
        .fetch(limit),
      this.db.select({ total: count() }).from(resolved).where(where),
    ]);
    const total = Number(totals[0]?.total ?? 0);
    return { [key]: rows, total, page, limit, hasMore: page * limit < total } as ResourceEnvelope<
      TKey,
      ContentRow
    > & { total: number; page: number; limit: number; hasMore: boolean };
  }

  /**
   * Đọc 1 row theo id, **loại trừ** row đã soft-delete.
   *
   * Dùng `.top(1)` chứ không `.limit(1)`: driver MSSQL của Drizzle 1.0 RC
   * dịch `.limit()` thành `OFFSET/FETCH` yêu cầu `ORDER BY`, còn `.top()`
   * dịch thẳng ra `TOP (n)` — đúng với cú pháp của TypeORM `take`.
   */
  async findById<TItem>(table: ContentTableName, id: string): Promise<TItem | null> {
    const resolved = this.resolve(table);
    const rows = (await this.db
      .select()
      .top(1)
      .from(resolved)
      .where(and(eq(resolved.id, id), isNull(resolved.deletedAt)))) as ContentRow[];
    return (rows[0] as TItem | undefined) ?? null;
  }

  /* ---------------------------------------------------------------- private */

  /**
   * Tra table object từ allowlist.
   *
   * Dùng `keyof typeof CONTENT_TABLES` làm kiểu khoá để TS chặn tên sai lúc
   * compile; ở runtime vẫn cần check vì `table` là `string` từ caller.
   */
  private resolve<T extends ContentTable>(table: ContentTableName): T {
    const found = CONTENT_TABLES[table] as T | undefined;
    if (!found) {
      throw new Error(
        `[content] Table is not in the read allowlist: "${table}". ` +
          `Allowed: ${CONTENT_TABLE_NAMES.join(', ')}`,
      );
    }
    return found;
  }

  /**
   * Thứ tự mặc định: `ORDER BY position ASC` cho bảng có cột `position`.
   *
   * Trả `undefined` (không `ORDER BY`) cho bảng không có `position` — đúng
   * như TypeORM khi `shouldSortByPosition = false`.
   */
  private defaultOrder(tableName: string, table: ContentTable): SQL | undefined {
    if (!POSITION_TABLES.has(tableName)) return undefined;
    const position = (table as { position?: unknown }).position;
    if (!position) return undefined;
    return asc(position as never);
  }
}

/** Row thô của bảng public — route tự khai báo DTO của mình rồi ép kiểu. */
type ContentRow = Record<string, unknown>;
