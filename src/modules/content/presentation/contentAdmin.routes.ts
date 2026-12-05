/**
 * Ghi noi dung (content) — CRUD co ban cho cac bang marketing/noi dung.
 *
 * FE truoc day tu ghi qua localStorage overlay. De bo hoan toan mock, BE phai
 * co endpoint ghi cho cac bang noi dung landing (articles, faq, how_it_works,
 * handouts, partners, testimonials, courses, platform_stats, crisis_resources)
 * + ngan hang cau hoi (quiz_questions).
 *
 * QUY TAC AN TOAN:
 *  - Moi truong input deu qua Zod `.strict()` → chan mass-assignment.
 *  - `id` do server sinh, khong tin client.
 *  - Soft delete qua `deleted_at` (co s san trong moi bang).
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`. Ba điểm khác biệt so với TypeORM:
 *
 * | Điều TypeORM làm | Cách làm ở đây |
 * | --- | --- |
 * | `getRepository(spec.table)` với tên bảng là chuỗi | registry `CONTENT_WRITABLE` map tên → table object (allowlist đóng) |
 * | `@DeleteDateColumn` tự lọc row đã xoá | `isNull(deletedAt)` tường minh ở mọi query đọc |
 * | `dataSource.transaction()` cho reorder | `withTx(db, …)` |
 *
 * Cột `ntext` (`fields`, `outcomes`, `languages`, `sessions`, `payload`) phải
 * `JSON.stringify` khi ghi và parse khi đọc — TypeORM dùng `simple-json` nên
 * tự làm việc này, Drizzle thì không.
 */
import { Router } from 'express';
import { z } from 'zod';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { cacheInvalidate } from '../../../core/cache/index.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { type Db, withTx } from '../../../database/db.js';
import {
  articles,
  counselorProfiles,
  crisisResources,
  faq,
  handoutDefinitions,
  howItWorks,
  partners,
  platformStats,
  testimonials,
} from '../../../database/drizzle/schema.js';

/** Chi quan tri vien va giam sat duoc sua noi dung dung chung. */
const CONTENT_EDITOR = roleGuard('admin', 'supervisor');

/**
 * Schema 1 field trong handout: FE trao đổi với dạng array of
 * {key, label, type, required?, placeholder?}. Schema cu (z.record) không
 * khớp dữ liệu thật trong DB — fix ngày 19/10/2026 khi smoke test Part 4.
 */
const handoutFieldSchema = z
  .object({
    key: z.string().min(1).max(100),
    label: z.string().min(1).max(255),
    type: z.string().min(1).max(50),
    required: z.boolean().optional(),
    placeholder: z.string().max(500).optional(),
  })
  .strict();

/**
 * Printable attachment of a handout (PDF/Word/Excel uploaded via
 * `/uploads/file`). All nullable: `null` removes the attachment.
 * Only https URLs are accepted so a stored link can never be `javascript:`.
 */
const handoutFileShape = {
  fileUrl: z
    .string()
    .max(1000)
    .refine(
      (v) => v.startsWith('/api/v1/media/') || (v.startsWith('https://') && URL.canParse(v)),
      {
        message: 'fileUrl phải là https:// hoặc đường dẫn media nội bộ /api/v1/media/',
      },
    )
    .nullable()
    .optional(),
  filePublicId: z.string().max(300).nullable().optional(),
  fileName: z.string().max(255).nullable().optional(),
  fileSize: z
    .number()
    .int()
    .min(0)
    .max(100 * 1024 * 1024)
    .nullable()
    .optional(),
  fileMime: z.string().max(150).nullable().optional(),
};

/** Article body is HTML from the rich text editor (tables/styles inflate it). */
const ARTICLE_BODY_MAX = 200_000;

/**
 * Bảng được phép ghi → table object của schema Drizzle.
 *
 * `as const` giữ literal type để `CONTENT_TABLES[path].create` ép được kiểu.
 * Đây cũng là allowlist bảo mật: route không nhận tên bảng tùy ý từ client.
 */
const WRITABLE_TABLES = {
  articles,
  faq,
  how_it_works: howItWorks,
  handouts: handoutDefinitions,
  partners,
  testimonials,
  counselors: counselorProfiles,
  platform_stats: platformStats,
  crisis_resources: crisisResources,
} as const;

/** Union table trong allowlist — `insert()/update()` nhận giá trị này. */
type WritableTable = (typeof WRITABLE_TABLES)[keyof typeof WRITABLE_TABLES];

/**
 * Tên bảng trong DB — dùng cho audit `entity` và JSON columns.
 *
 * Khoá của `WRITABLE_TABLES` **đã** là tên bảng thật trong DB, nên không
 * cần map dịch: `platform-stats` (URL) → `platform_stats` (DB) được đổi
 * tên ngay ở khoá.
 */
type TableName = keyof typeof WRITABLE_TABLES;

/** Cột JSON của từng bảng: tên cột → cần serialize không. */
const JSON_COLUMNS: Record<TableName, readonly string[]> = {
  articles: [],
  faq: [],
  how_it_works: [],
  handouts: ['fields'],
  partners: [],
  testimonials: [],
  counselors: ['specialty', 'languages', 'certifications'],
  platform_stats: [],
  crisis_resources: ['languages'],
};

/**
 * Serialize các cột `ntext` chứa array trong body trước khi ghi.
 *
 * `simple-json` của TypeORM tự làm bước này; Drizzle ghi thẳng nên nếu bỏ
 * qua sẽ lưu chuỗi `"a,b"` (do `String(array)`) thay vì JSON hợp lệ.
 */
function encodeJsonColumns(
  table: TableName,
  body: Record<string, unknown>,
): Record<string, unknown> {
  const jsonCols = JSON_COLUMNS[table];
  if (jsonCols.length === 0) return body;

  const out: Record<string, unknown> = { ...body };
  for (const col of jsonCols) {
    const value = out[col];
    // `undefined` = không gửi field này (không đụng DB); `null` = xoá hẳn.
    if (value === undefined || value === null) continue;
    out[col] = JSON.stringify(value);
  }
  return out;
}

/** Chi tiet tung bang: schema Zod cho create/update + ai duoc ghi. */
interface ContentTableSpec {
  key: string;
  create: z.ZodType<Record<string, unknown>>;
  update: z.ZodType<Record<string, unknown>>;
  writer?: ReturnType<typeof roleGuard>;
  /**
   * Path URL dùng cho ghi (POST/PUT/DELETE).
   *
   * Mặc định = tên bảng trong DB. Chỉ khai báo khác khi URL public đọc
   * (xem `content.routes.ts`) dùng dấu gạch ngang còn tên bảng dùng gạch
   * dưới — ví dụ `/stats` ↔ `platform_stats`.
   */
  routePath?: string;
}

const CONTENT_TABLES: Record<TableName, ContentTableSpec> = {
  articles: {
    key: 'articles',
    create: z
      .object({
        category: z.string().max(100).default('Tổng quát'),
        title: z.string().min(1).max(500),
        excerpt: z.string().max(2000).nullable().optional(),
        author: z.string().max(255).nullable().optional(),
        readTime: z.number().int().min(1).max(120).default(5),
        published: z.boolean().default(true),
        image: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
        body: z.string().max(ARTICLE_BODY_MAX).nullable().optional(),
        slug: z.string().max(300).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        category: z.string().max(100).optional(),
        title: z.string().min(1).max(500).optional(),
        excerpt: z.string().max(2000).nullable().optional(),
        author: z.string().max(255).nullable().optional(),
        readTime: z.number().int().min(1).max(120).optional(),
        published: z.boolean().optional(),
        image: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
        body: z.string().max(ARTICLE_BODY_MAX).nullable().optional(),
        slug: z.string().max(300).nullable().optional(),
      })
      .strict(),
  },

  faq: {
    key: 'faqs',
    create: z
      .object({
        question: z.string().min(1).max(500),
        answer: z.string().min(1).max(4000),
        position: z.number().int().min(0).max(9999).default(0),
      })
      .strict(),
    update: z
      .object({
        question: z.string().min(1).max(500).optional(),
        answer: z.string().min(1).max(4000).optional(),
        position: z.number().int().min(0).max(9999).optional(),
      })
      .strict(),
  },

  how_it_works: {
    key: 'steps',
    routePath: 'how-it-works',
    create: z
      .object({
        position: z.number().int().min(0).max(9999).default(0),
        title: z.string().min(1).max(500),
        description: z.string().max(4000).nullable().optional(),
        icon: z.string().max(100).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        position: z.number().int().min(0).max(9999).optional(),
        title: z.string().min(1).max(500).optional(),
        description: z.string().max(4000).nullable().optional(),
        icon: z.string().max(100).nullable().optional(),
      })
      .strict(),
  },

  handouts: {
    key: 'handouts',
    create: z
      .object({
        title: z.string().min(1).max(500),
        category: z.string().max(100).default('general'),
        duration: z.string().max(100).nullable().optional(),
        source: z.string().max(500).nullable().optional(),
        description: z.string().max(2000).nullable().optional(),
        fields: z.array(handoutFieldSchema).max(50).optional(),
        ...handoutFileShape,
      })
      .strict(),
    update: z
      .object({
        title: z.string().min(1).max(500).optional(),
        category: z.string().max(100).optional(),
        duration: z.string().max(100).nullable().optional(),
        source: z.string().max(500).nullable().optional(),
        description: z.string().max(2000).nullable().optional(),
        fields: z.array(handoutFieldSchema).max(50).optional(),
        ...handoutFileShape,
      })
      .strict(),
  },

  partners: {
    key: 'partners',
    writer: roleGuard('admin'),
    create: z
      .object({
        name: z.string().min(1).max(255),
        logo: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
        url: z.string().max(500).nullable().optional(),
        type: z
          .enum(['government', 'international', 'academic', 'association'])
          .default('association'),
      })
      .strict(),
    update: z
      .object({
        name: z.string().min(1).max(255).optional(),
        logo: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
        url: z.string().max(500).nullable().optional(),
        type: z.enum(['government', 'international', 'academic', 'association']).optional(),
      })
      .strict(),
  },

  testimonials: {
    key: 'testimonials',
    writer: roleGuard('admin'),
    create: z
      .object({
        name: z.string().min(1).max(255),
        role: z.string().max(255).nullable().optional(),
        content: z.string().max(4000).nullable().optional(),
        rating: z.number().int().min(1).max(5).default(5),
        avatar: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        name: z.string().min(1).max(255).optional(),
        role: z.string().max(255).nullable().optional(),
        content: z.string().max(4000).nullable().optional(),
        rating: z.number().int().min(1).max(5).optional(),
        avatar: z.string().max(500).nullable().optional(),
        imagePublicId: z.string().max(200).nullable().optional(),
      })
      .strict(),
  },

  counselors: {
    key: 'counselors',
    writer: roleGuard('admin'),
    create: z
      .object({
        userId: z.string().min(1).max(64),
        title: z.string().max(255).nullable().optional(),
        specialty: z.array(z.string()).nullable().optional(),
        bio: z.string().max(4000).nullable().optional(),
        pricePerSession: z.number().int().min(0).default(0),
        experienceYears: z.number().int().min(0).default(0),
        approach: z.string().max(255).nullable().optional(),
        languages: z.array(z.string()).nullable().optional(),
        certifications: z.array(z.string()).nullable().optional(),
        crisisCompetent: z.boolean().default(false),
        maxSeverity: z.string().max(32).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        title: z.string().max(255).nullable().optional(),
        specialty: z.array(z.string()).nullable().optional(),
        bio: z.string().max(4000).nullable().optional(),
        pricePerSession: z.number().int().min(0).optional(),
        experienceYears: z.number().int().min(0).optional(),
        approach: z.string().max(255).nullable().optional(),
        languages: z.array(z.string()).nullable().optional(),
        certifications: z.array(z.string()).nullable().optional(),
        crisisCompetent: z.boolean().optional(),
        maxSeverity: z.string().max(32).nullable().optional(),
      })
      .strict(),
  },

  platform_stats: {
    key: 'stats',
    routePath: 'stats',
    writer: roleGuard('admin'),
    create: z
      .object({
        key: z.string().min(1).max(64),
        value: z.number().int().default(0),
        suffix: z.string().max(20).nullable().optional(),
        label: z.string().min(1).max(255),
        source: z.string().max(255).nullable().optional(),
        icon: z.string().max(100).nullable().optional(),
      })
      .strict(),
    update: z
      .object({
        value: z.number().int().optional(),
        suffix: z.string().max(20).nullable().optional(),
        label: z.string().min(1).max(255).optional(),
        source: z.string().max(255).nullable().optional(),
        icon: z.string().max(100).nullable().optional(),
      })
      .strict(),
  },

  crisis_resources: {
    key: 'hotlines',
    routePath: 'crisis-resources',
    create: z
      .object({
        name: z.string().min(1).max(255),
        phone: z.string().min(1).max(64),
        availability: z.string().max(100).nullable().optional(),
        languages: z.array(z.string()).nullable().optional(),
        region: z.string().max(100).nullable().optional(),
        type: z
          .enum(['emergency', 'mental-health', 'crisis', 'support', 'youth', 'women', 'other'])
          .default('mental-health'),
        description: z.string().max(2000).nullable().optional(),
        published: z.boolean().default(true),
      })
      .strict(),
    update: z
      .object({
        name: z.string().min(1).max(255).optional(),
        phone: z.string().min(1).max(64).optional(),
        availability: z.string().max(100).nullable().optional(),
        languages: z.array(z.string()).nullable().optional(),
        region: z.string().max(100).nullable().optional(),
        type: z
          .enum(['emergency', 'mental-health', 'crisis', 'support', 'youth', 'women', 'other'])
          .optional(),
        description: z.string().max(2000).nullable().optional(),
        published: z.boolean().optional(),
      })
      .strict(),
  },
};

/**
 * Sinh id doc lap cho tung bang.
 */
function generateId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Vien de ghi noi dung dung chung — gan `requireAuth` + `roleGuard` + limiter. */
export function createContentAdminRouter(db: Db): Router {
  const router = Router();
  const audit = new DrizzleAuditService(db);

  /**
   * ─── Reorder bang noi dung co truong `position` ────────────────
   *
   * Hien tai chi co 2 bang dung UI kéo-tha de sap xep lai: `faq` va
   * `how_it_works`.
   *
   * QUAN TRONG: Block nay DUOC DAT TRUOC vong lap CONTENT_TABLES de cac
   * route `PUT /:path/_reorder` duoc dang ky TRUOC `PUT /:path/:id`.
   * Express 5 (path-to-regexp v8) match route theo thu tu dang ky, KHONG
   * co co che "route cu the thang route co param". Neu `_reorder` dang ky
   * sau `:id`, request `PUT /faq/_reorder` se match nham vao
   * `PUT /faq/:id` voi `:id = "_reorder"`, sau do Zod schema `.strict()`
   * cua `faq.update` reject key `ids` → 422 Unprocessable Entity.
   *
   * Noi cac endpoint nay ngoai CONTENT_TABLES vi:
   *   - Chi 1 so bang co column `position`
   *   - Hanh vi reorder giong nhau giua cac bang
   *   - Them bang moi chi can push vao REORDER_TABLES, khong sua route
   */
  const REORDER_TABLES: ReadonlyArray<{
    path: 'faq' | 'how-it-works';
    tableName: string;
    table: typeof faq | typeof howItWorks;
    key: string;
  }> = [
    { path: 'faq', tableName: 'faq', table: faq, key: 'faqs' },
    { path: 'how-it-works', tableName: 'how_it_works', table: howItWorks, key: 'steps' },
  ];

  // `.passthrough()` de tranh reject neu client gui them field phu (vd tu
  // update cu). Chi can `ids` la du lieu de thuc hien reorder.
  // `.min(1)` chan ids = [] (no-op, gay SQL `IN ()` invalid) va ids missing.
  const reorderSchema = z
    .object({
      ids: z.array(z.string().min(1)).min(1, 'Danh sách mã định danh không được rỗng'),
    })
    .passthrough();

  /**
   * Body cho `POST /:path/bulk-delete`.
   *
   * `.min(1)` — bắt buộc: `inArray_` sinh SQL `IN (...)`, MSSQL không chấp
   * nhận danh sách rỗng.
   * `.max(200)` — chặn payload bị lạm dụng; 200 dư cho một lần "chọn tất cả"
   * trên bất kỳ trang CMS nào.
   * `.strict()` — chặn mass-assignment (giống mọi schema ghi khác).
   */
  const bulkDeleteSchema = z
    .object({
      ids: z.array(z.string().min(1)).min(1, 'Danh sách mã định danh không được rỗng').max(200),
    })
    .strict();

  for (const { path, tableName, table, key } of REORDER_TABLES) {
    router.put(
      `/${path}/_reorder`,
      requireAuth,
      CONTENT_EDITOR,
      clinicalLimiter,
      validate({ body: reorderSchema }),
      asyncHandler(async (req, res) => {
        const ids = (req.body as { ids: string[] }).ids;

        // Verify tat ca id ton tai (chua soft-delete) — tranh stale id.
        const existing = await db
          .select({ id: table.id, position: table.position })
          .from(table)
          .where(and(inArray_(table.id, ids), isNull(table.deletedAt)))
          .orderBy(asc(table.position), asc(table.id));

        if (existing.length !== ids.length) {
          throw AppError.validation(
            { providedIds: ids, foundIds: existing.map((r) => r.id) },
            'Một số mục không tồn tại hoặc đã bị xóa',
          );
        }

        // Preserve the selected rows' position slots when reordering a page.
        await withTx(async (tx) => {
          for (let i = 0; i < ids.length; i++) {
            const rowId = ids[i];
            if (rowId === undefined) continue;
            await tx
              .update(table)
              .set({ position: existing[i]!.position })
              .where(eq(table.id, rowId));
          }
        });

        await cacheInvalidate('v1:content:*');
        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'reorder',
          entity: tableName,
          // `entity_id` column la nvarchar(64) — ids.join(',') co the vuot
          // qua (vd 10 items × ~8 chars = 79 chars). Truncate de khong bi
          // TDS protocol mismatch (`0xE7` error). Day du thong tin van
          // duoc luu trong `metadata` (nvarchar(max)).
          entityId: ids.length <= 4 ? ids.join(',') : `${ids.length} items`,
          metadata: { ids },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });

        res.json({ [key]: { success: true, count: ids.length } });
      }),
    );
  }

  for (const [path, spec] of Object.entries(CONTENT_TABLES) as Array<
    [TableName, ContentTableSpec]
  >) {
    // The exercise library is bundled with the frontend; admin catalog writes are retired.
    if (path === 'handouts') continue;
    const writer = spec.writer ?? CONTENT_EDITOR;
    const table = WRITABLE_TABLES[path];
    /**
     * Path URL cho route ghi — mặc định = tên bảng, nhưng có thể khai báo
     * khác (vd `stats` cho bảng `platform_stats`) để khớp với path public đọc.
     */
    const routePath = spec.routePath ?? path;

    /** POST /:path — tao moi. */
    router.post(
      `/${routePath}`,
      requireAuth,
      writer,
      clinicalLimiter,
      validate({ body: spec.create }),
      asyncHandler(async (req, res) => {
        const body = req.body as Record<string, unknown>;
        const id = generateId(path.slice(0, 3));

        // Slug uniqueness check (chi ap dung cho cac spec co `slug`).
        const incomingSlug = body.slug;
        if (typeof incomingSlug === 'string' && incomingSlug.length > 0) {
          const dup = await findBySlug(db, table, incomingSlug);
          if (dup) {
            throw AppError.conflict(`Slug "${incomingSlug}" đã được dùng cho bài viết khác`);
          }
        }

        const now = new Date().toISOString();
        await db.insert(table).values({
          id,
          ...encodeJsonColumns(tableNameFor(path), body),
          createdAt: now,
          updatedAt: now,
        } as never);

        await cacheInvalidate('v1:content:*');
        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'create',
          entity: tableNameFor(path),
          entityId: id,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        res.status(201).json({ id, ...body });
      }),
    );

    /** PUT /:path/:id — sua. */
    router.put(
      `/${routePath}/:id`,
      requireAuth,
      writer,
      clinicalLimiter,
      validate({ body: spec.update }),
      asyncHandler(async (req, res) => {
        const id = req.params.id as string;
        const body = req.body as Record<string, unknown>;
        const existing = await findById(db, table, id);
        if (!existing) throw AppError.notFound(spec.key);

        // Slug uniqueness check khi sua.
        const incomingSlug = body.slug;
        if (typeof incomingSlug === 'string' && incomingSlug.length > 0) {
          const dup = await findBySlug(db, table, incomingSlug, id);
          if (dup) {
            throw AppError.conflict(`Slug "${incomingSlug}" đã được dùng cho bài viết khác`);
          }
        }

        await db
          .update(table)
          .set({
            ...encodeJsonColumns(tableNameFor(path), body),
            updatedAt: new Date().toISOString(),
          })
          .where(eq(table.id, id));

        await cacheInvalidate('v1:content:*');
        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'update',
          entity: tableNameFor(path),
          entityId: id,
          metadata: {
            changes: Object.fromEntries(
              Object.entries(body)
                .filter(
                  ([field, value]) => JSON.stringify(existing[field]) !== JSON.stringify(value),
                )
                .map(([field, value]) => [field, { old: existing[field] ?? null, new: value }]),
            ),
          },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        const updated = await findById(db, table, id);
        res.json(updated);
      }),
    );

    /**
     * POST /:path/bulk-delete — xoá hàng loạt (soft delete).
     *
     * VÌ SAO CẦN ENDPOINT RIÊNG thay vì FE gọi N lần `DELETE /:path/:id`:
     *  1. **Rate limit** — `clinicalLimiter` cho phép 30 req / 15 phút. Xoá 50
     *     mục bằng 50 request sẽ chạm trần và bị 429 giữa chừa, để lại trạng
     *     thái nửa vời. Một request bulk = một lần đếm.
     *  2. **Audit trail** — mỗi lần xoá đơn lẻ tạo một audit row riêng, không
     *     có bản ghi nào nói "admin X đã xoá 50 mục". Bulk ghi MỘT record,
     *     đầy đủ danh sách id nằm trong `metadata`.
     *  3. **All-or-nothing** — xoá trong transaction: hoặc xoá hết, hoặc
     *     không xoá gì. Không để lại trạng thái nửa vời cho dữ liệu marketing.
     *
     * VÌ SAO dùng `POST` chứ không phải `DELETE` với body:
     *  - `DELETE` có body là pattern dễ vỡ qua proxy (body bị drop).
     *  - Express 5 match route theo thứ tự đăng ký: `/:path/bulk-delete` phải
     *    đăng ký TRƯỚC `/:path/:id`, nếu không request sẽ bị route `:id` bắt
     *    mất với `:id = "bulk-delete"`.
     *
     * `entity_id` là `nvarchar(64)` nên không lưu được danh sách id dài →
     * đặt `entityId = "bulk:<count>"` và đưa ids đầy đủ vào `metadata`
     * (`nvarchar(max)`) — cùng pattern với reorder.
     */
    router.post(
      `/${routePath}/bulk-delete`,
      requireAuth,
      writer,
      clinicalLimiter,
      validate({ body: bulkDeleteSchema }),
      asyncHandler(async (req, res) => {
        const ids = (req.body as { ids: string[] }).ids;
        const now = new Date().toISOString();

        // Soft delete 1 lần cho tat ca id — `IN (...)` de tranh N round-trip.
        // `isNull(deletedAt)` bo qua id da xoa (idempotent).
        await withTx(async (tx) => {
          await tx
            .update(table)
            .set({ deletedAt: now, updatedAt: now })
            .where(and(inArray_(table.id, ids), isNull(table.deletedAt)));
        });

        await cacheInvalidate('v1:content:*');
        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'delete',
          entity: tableNameFor(path),
          entityId: `bulk:${ids.length}`,
          metadata: { ids, count: ids.length },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        res.status(204).send();
      }),
    );

    /** DELETE /:path/:id — xoa mem (dat `deleted_at`). */
    router.delete(
      `/${routePath}/:id`,
      requireAuth,
      writer,
      clinicalLimiter,
      asyncHandler(async (req, res) => {
        const id = req.params.id as string;
        const existing = await findById(db, table, id);
        if (!existing) throw AppError.notFound(spec.key);

        // Soft delete: UPDATE `deleted_at` thay vì DELETE — cùng hành vi
        // `repo.update({ id }, { deletedAt: new Date() })` của TypeORM.
        await db
          .update(table)
          .set({ deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
          .where(eq(table.id, id));

        await cacheInvalidate('v1:content:*');
        await audit.record({
          actorId: req.user?.id ?? null,
          action: 'delete',
          entity: tableNameFor(path),
          entityId: id,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        res.status(204).send();
      }),
    );
  }

  return router;
}

/* ------------------------------------------------------------------ helpers */

/** Path URL → tên bảng trong DB (dùng cho audit `entity` + JSON columns). */
function tableNameFor(path: TableName): TableName {
  return path;
}

/** `IN (...)` — MSSQL yêu cầu danh sách không rỗng, caller đã validate `.min(1)`. */
function inArray_(column: unknown, values: readonly string[]) {
  return inArray(column as never, values as never[]);
}

/** Đọc 1 row theo id, loại trừ soft-delete. */
async function findById(
  db: Db,
  table: WritableTable,
  id: string,
): Promise<Record<string, unknown> | null> {
  const rows = await db
    .select()
    .top(1)
    .from(table)
    .where(and(eq(table.id, id), isNull(table.deletedAt)));
  return (rows[0] as Record<string, unknown> | undefined) ?? null;
}

/**
 * Slug uniqueness check.
 *
 * Bản TypeORM chạy `WHERE slug = :slug AND deleted_at IS NULL`. Bảng không
 * phải bảng nào cũng có `slug` — chỉ `articles` — nên hàm nhận table và
 * trả `null` nếu bảng không có cột `slug`.
 */
async function findBySlug(
  db: Db,
  table: WritableTable,
  slug: string,
  excludeId?: string,
): Promise<{ id: string } | null> {
  const columns = table as unknown as { slug?: unknown; id: unknown; deletedAt?: unknown };
  if (!columns.slug) return null;

  const conditions = [eq(columns.slug as never, slug), isNull(columns.deletedAt as never)];
  // Khi sửa, chính row đang sửa không tính là trùng.
  if (excludeId) conditions.push(ne(columns.id as never, excludeId));

  const rows = await db
    .select({ id: columns.id as never })
    .top(1)
    .from(table)
    .where(and(...conditions));
  return rows[0] ? { id: rows[0].id } : null;
}

/**
 * `ntext` chứa JSON → object.
 *
 * Nuốt lỗi parse: payload hỏng không được làm sập endpoint kho câu hỏi.
 */
