/**
 * Ghi chương trình giảng dạy landing (marketing) — CRUD trên bảng `treatment_curricula`.
 *
 * ## Bối cảnh (Phase E)
 *
 * Bảng `courses` (marketing) đã được hợp nhất vào `treatment_curricula`
 * với cột `is_listing = 1`. `GET /api/v1/courses` đọc trực tiếp bảng đó
 * và trả về **đúng shape cũ** để landing page không phải sửa.
 *
 * Nhưng `contentAdmin.routes.ts` vẫn dùng allowlist bảng 1-1 (`CONTENT_TABLES`),
 * nên route `POST/PUT/DELETE /content-admin/courses` không tồn tại → mọi thao
 * tác ghi từ trang "Khóá học (landing)" đều 404. File này khôi phục write
 * path mà **không** tạo lại bảng `courses` và **không** đụng allowlist đóng
 * của `contentAdmin.routes.ts` (giữ nguyên 8 bảng đang chạy tốt).
 *
 * ## Vì sao file riêng thay vì thêm vào `CONTENT_TABLES`
 *
 * `treatment_curricula` không "1-1 với schema":
 * - tên cột lệch với contract cũ (`description` → `summary`,
 *   `duration` → `duration_label`, `sessions` → `session_count`,
 *   `counselorId` → `marketing_counselor_id`);
 * - có cột `ntext` chứa JSON (`outcomes`) cần serialize khi ghi và parse khi
 *   đọc (helper `encodeJsonColumns` của `contentAdmin.routes.ts` chỉ serialize);
 * - có cột `bit`/`int` có DEFAULT trong DB — body thiếu field không được ghi
 *   đè giá trị mặc định.
 *
 * ## Contract (giữ nguyên tên field cũ → FE không phải sửa 1 dòng)
 *
 * `POST   /api/v1/content-admin/courses`      → 201 `{ id, ...payload }`
 * `PUT    /api/v1/content-admin/courses/:id`  → 200 `{ id, ...payload }`
 * `DELETE /api/v1/content-admin/courses/:id`  → 204
 *
 * ## Ràng buộc an toàn
 *
 * 1. `scope` và `isListing` **luôn do server quyết định** — client gửi thêm
 *    sẽ bị Zod `.strict()` reject (422). Nếu client tự set `isListing=false`
 *    thì chương trình giảng dạy biến mất khỏi landing.
 * 2. Mọi query write lọc `is_listing = 1` → admin marketing **không** sửa/xoá
 *    được curriculum lâm sàng (`is_listing = 0`) dù có đoán đúng id.
 * 3. Id trỏ tới curriculum lâm sàng trả **404** (không phải 403) — 403 lộ ra
 *    sự tồn tại của tài nguyên lâm sàng.
 * 4. Xoá là **soft delete** (`deleted_at`) — chương trình giảng dạy đã enroll vẫn cần dữ liệu.
 */
import { Router } from 'express';
import { z } from 'zod';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { asyncHandler, validate } from '../../../core/http/validate.js';
import { clinicalLimiter } from '../../../core/http/rateLimit.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { AppError } from '../../../core/errors/AppError.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { type Db, withTx } from '../../../database/db.js';
import { treatmentCurricula } from '../../../database/drizzle/schema.js';

/** Chi quan tri vien va giam sat duoc sua noi dung dung chung. */
const CONTENT_EDITOR = roleGuard('admin', 'supervisor');

/**
 * Payload của chương trình giảng dạy landing — giữ **đúng tên field cũ** để FE
 * (`AdminCoursesMarketingPage`) không phải sửa.
 *
 * `.strict()` chặn mass-assignment: client không thể gửi `scope`,
 * `isListing`, `id`, `sessionCount`... ngoài danh sách cho phép.
 */
export const courseListingPayloadSchema = z
  .object({
    title: z.string().min(1).max(500),
    subtitle: z.string().max(500).nullable().optional(),
    description: z.string().max(4000).nullable().optional(),
    image: z.string().max(500).nullable().optional(),
    imagePublicId: z.string().max(200).nullable().optional(),
    price: z.number().int().min(0).max(2_147_483_647).default(0),
    priceLabel: z.string().max(100).nullable().optional(),
    originalPrice: z.string().max(100).nullable().optional(),
    category: z.string().max(100).nullable().optional(),
    level: z.string().max(100).nullable().optional(),
    duration: z.string().max(100).nullable().optional(),
    sessions: z.number().int().min(0).max(9999).nullable().optional(),
    outcomes: z.array(z.string().max(1000)).max(50).nullable().optional(),
    certificate: z.boolean().default(false),
    featured: z.boolean().default(false),
    counselorId: z.string().max(64).nullable().optional(),
  })
  .strict();

/**
 * Schema update — `.partial()` nhưng **không** dùng `.default()` (default của
 * create sẽ ghi đè giá trị cũ khi client gửi body thiếu field).
 */
export const courseListingUpdateSchema = z
  .object({
    title: z.string().min(1).max(500).optional(),
    subtitle: z.string().max(500).nullable().optional(),
    description: z.string().max(4000).nullable().optional(),
    image: z.string().max(500).nullable().optional(),
    imagePublicId: z.string().max(200).nullable().optional(),
    price: z.number().int().min(0).max(2_147_483_647).optional(),
    priceLabel: z.string().max(100).nullable().optional(),
    originalPrice: z.string().max(100).nullable().optional(),
    category: z.string().max(100).nullable().optional(),
    level: z.string().max(100).nullable().optional(),
    duration: z.string().max(100).nullable().optional(),
    sessions: z.number().int().min(0).max(9999).nullable().optional(),
    outcomes: z.array(z.string().max(1000)).max(50).nullable().optional(),
    certificate: z.boolean().optional(),
    featured: z.boolean().optional(),
    counselorId: z.string().max(64).nullable().optional(),
  })
  .strict();

/** Payload sau validate (create). */
export type CourseListingPayload = z.infer<typeof courseListingPayloadSchema>;

/**
 * Body cho `POST /content-admin/courses/bulk-delete`.
 *
 * `.min(1)` — bắt buộc: `inArray` sinh SQL `IN (...)`, MSSQL không chấp nhận
 * danh sách rỗng.
 * `.max(200)` — chặn payload bị lạm dụng.
 * `.strict()` — chặn mass-assignment (giống mọi schema ghi khác).
 */
const bulkDeleteSchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1, 'Danh sách mã định danh không được rỗng').max(200),
  })
  .strict();
/** Row của bảng `treatment_curricula` (chỉ các cột route này dùng). */
type ListingRow = {
  id: string;
  title: string;
  subtitle: string | null;
  summary: string | null;
  image: string | null;
  imagePublicId: string | null;
  price: number;
  priceLabel: string | null;
  originalPrice: string | null;
  category: string | null;
  level: string | null;
  durationLabel: string | null;
  sessionCount: number;
  outcomes: string | null;
  certificate: boolean;
  featured: boolean;
  marketingCounselorId: string | null;
  scope: string;
  isListing: boolean;
};

/**
 * Map payload (contract cũ) → tên cột trong DB.
 *
 * Chỉ trả về field **có mặt trong payload** — update partial không được ghi
 * đè cột không được nhắc tới.
 */
export function mapCoursePayloadToColumns(
  payload: Partial<CourseListingPayload>,
): Record<string, unknown> {
  const columns: Record<string, unknown> = {};

  if ('title' in payload) columns.title = payload.title;
  if ('subtitle' in payload) columns.subtitle = payload.subtitle ?? null;
  if ('description' in payload) columns.summary = payload.description ?? null;
  if ('image' in payload) columns.image = payload.image ?? null;
  if ('imagePublicId' in payload) columns.imagePublicId = payload.imagePublicId ?? null;
  if ('price' in payload) columns.price = payload.price ?? 0;
  if ('priceLabel' in payload) columns.priceLabel = payload.priceLabel ?? null;
  if ('originalPrice' in payload) columns.originalPrice = payload.originalPrice ?? null;
  if ('category' in payload) columns.category = payload.category ?? null;
  if ('level' in payload) columns.level = payload.level ?? null;
  if ('duration' in payload) columns.durationLabel = payload.duration ?? null;
  if ('sessions' in payload) columns.sessionCount = payload.sessions ?? null;
  if ('outcomes' in payload) {
    // Cột `ntext` — phải serialize JSON, nếu không sẽ lưu `"a,b"`.
    columns.outcomes = JSON.stringify(payload.outcomes ?? []);
  }
  if ('certificate' in payload) columns.certificate = payload.certificate ?? false;
  if ('featured' in payload) columns.featured = payload.featured ?? false;
  if ('counselorId' in payload) columns.marketingCounselorId = payload.counselorId ?? null;

  return columns;
}

/**
 * Map row trong DB → payload (contract cũ) để trả về cho FE.
 *
 * `outcomes` được parse từ JSON string về array — FE cần `Array.isArray(...)`
 * để prefill form sửa.
 */
export function mapCourseRowToPayload(row: ListingRow): Record<string, unknown> {
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    description: row.summary,
    image: row.image,
    imagePublicId: row.imagePublicId,
    price: row.price,
    priceLabel: row.priceLabel,
    originalPrice: row.originalPrice,
    category: row.category,
    level: row.level,
    duration: row.durationLabel,
    sessions: row.sessionCount,
    outcomes: parseOutcomes(row.outcomes),
    certificate: row.certificate,
    featured: row.featured,
    counselorId: row.marketingCounselorId,
  };
}

/** `ntext` chứa JSON array → mảng string (nuốt lỗi, trả `[]`). */
function parseOutcomes(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

/** Sinh id độc lập cho chương trình giảng dạy landing. */
function generateId(): string {
  return `lst-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Đọc 1 chương trình giảng dạy landing theo id.
 *
 * Bắt buộc lọc `is_listing = 1` — bảng này chứa cả curriculum lâm sàng.
 */
async function findListingById(db: Db, id: string): Promise<ListingRow | null> {
  const rows = await db
    .select()
    .top(1)
    .from(treatmentCurricula)
    .where(
      and(
        eq(treatmentCurricula.id, id),
        eq(treatmentCurricula.isListing, true),
        isNull(treatmentCurricula.deletedAt),
      ),
    );
  return (rows[0] as ListingRow | undefined) ?? null;
}

export function createCoursesAdminRouter(db: Db): Router {
  const router = Router();
  const audit = new DrizzleAuditService(db);

  /** POST / — tạo chương trình giảng dạy landing mới. */
  router.post(
    '/',
    requireAuth,
    CONTENT_EDITOR,
    clinicalLimiter,
    validate({ body: courseListingPayloadSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as CourseListingPayload;
      const id = generateId();
      const now = new Date().toISOString();

      await db.insert(treatmentCurricula).values({
        id,
        ...mapCoursePayloadToColumns(body),
        // Server quyết định 2 field này — không bao giờ nhận từ client.
        scope: 'global',
        isListing: true,
        // `shortTitle` để màn hình lâm sàng không trống khi đọc chung bảng.
        shortTitle: body.title.slice(0, 255),
        // Cột có DEFAULT trong DB nhưng ghi tường minh cho rõ ràng.
        sessionCount: body.sessions ?? 1,
        sessionDurationMin: 50,
        format: 'video',
        minSeverity: 'mild',
        maxSeverity: 'severe',
        targetSpecialty: JSON.stringify([]),
        populationSuitability: JSON.stringify([]),
        techniques: JSON.stringify([]),
        createdAt: now,
        updatedAt: now,
      } as never);

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'create',
        entity: 'treatment_curricula',
        entityId: id,
        metadata: { listing: true },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(201).json({ id, ...body });
    }),
  );

  /** PUT /:id — sửa chương trình giảng dạy landing. */
  router.put(
    '/:id',
    requireAuth,
    CONTENT_EDITOR,
    clinicalLimiter,
    validate({ body: courseListingUpdateSchema }),
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const body = req.body as Partial<CourseListingPayload>;
      const existing = await findListingById(db, id);
      // 404 cho cả "không tồn tại" lẫn "là curriculum lâm sàng" — không lộ ra
      // sự tồn tại của tài nguyên lâm sàng.
      if (!existing) throw AppError.notFound('chương trình giảng dạy landing');

      const columns = mapCoursePayloadToColumns(body);
      // `sessionCount = null` sẽ làm landing hiện "0 buổi" → bỏ qua khi null.
      if (columns.sessionCount === null) delete columns.sessionCount;

      await db
        .update(treatmentCurricula)
        .set({ ...columns, updatedAt: new Date().toISOString() })
        .where(
          and(
            eq(treatmentCurricula.id, id),
            eq(treatmentCurricula.isListing, true),
            isNull(treatmentCurricula.deletedAt),
          ),
        );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'update',
        entity: 'treatment_curricula',
        entityId: id,
        metadata: {
          listing: true,
          changes: Object.fromEntries(
            Object.entries(columns)
              .filter(
                ([field, value]) =>
                  JSON.stringify(existing[field as keyof typeof existing]) !==
                  JSON.stringify(value),
              )
              .map(([field, value]) => [
                field,
                { old: existing[field as keyof typeof existing] ?? null, new: value },
              ]),
          ),
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      const updated = await findListingById(db, id);
      res.json(updated ? mapCourseRowToPayload(updated) : { id, ...body });
    }),
  );

  /** DELETE /:id — xoá mềm (đặt `deleted_at`). */
  router.delete(
    '/:id',
    requireAuth,
    CONTENT_EDITOR,
    clinicalLimiter,
    asyncHandler(async (req, res) => {
      const id = req.params.id as string;
      const existing = await findListingById(db, id);
      if (!existing) throw AppError.notFound('chương trình giảng dạy landing');

      const now = new Date().toISOString();
      await db
        .update(treatmentCurricula)
        .set({ deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(treatmentCurricula.id, id),
            eq(treatmentCurricula.isListing, true),
            isNull(treatmentCurricula.deletedAt),
          ),
        );

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'delete',
        entity: 'treatment_curricula',
        entityId: id,
        metadata: { listing: true },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(204).send();
    }),
  );

  /**
   * POST /bulk-delete — xoá hàng loạt chương trình landing (soft delete).
   *
   * VÌ SAO CẦN ENDPOINT RIÊNG thay vì FE gọi N lần `DELETE /:id`:
   *  1. **Rate limit** — `clinicalLimiter` cho phép 30 req / 15 phút. Xoá 50
   *     chương trình bằng 50 request sẽ chạm trần và bị 429 giữa chừa, để lại
   *     trạng thái nửa vời. Một request bulk = một lần đếm.
   *  2. **Audit trail** — mỗi lần xoá đơn lẻ tạo một audit row riêng, không
   *     có bản ghi nào nói "admin X đã xoá 50 chương trình". Bulk ghi MỘT
   *     record, đầy đủ danh sách id nằm trong `metadata`.
   *  3. **All-or-nothing** — xoá trong transaction: hoặc xoá hết, hoặc không
   *     xoá gì.
   *
   * VÌ SAO dùng `POST` chứ không phải `DELETE` với body:
   *  - `DELETE` có body là pattern dễ vỡ qua proxy (body bị drop).
   *  - Express match route theo thứ tự đăng ký: `/bulk-delete` phải đăng ký
   *    TRƯỚC `/:id`, nếu không request sẽ bị route `:id` bắt mất với
   *    `:id = "bulk-delete"`.
   *
   * `entity_id` là `nvarchar(64)` nên không lưu được danh sách id dài → đặt
   * `entityId = "bulk:<count>"` và đưa ids đầy đủ vào `metadata`.
   */
  router.post(
    '/bulk-delete',
    requireAuth,
    CONTENT_EDITOR,
    clinicalLimiter,
    validate({ body: bulkDeleteSchema }),
    asyncHandler(async (req, res) => {
      const ids = (req.body as { ids: string[] }).ids;
      const now = new Date().toISOString();

      // Soft delete 1 lần cho tat ca id — `IN (...)` de tranh N round-trip.
      // `isNull(deletedAt)` bo qua id da xoa (idempotent).
      await withTx(async (tx) => {
        await tx
          .update(treatmentCurricula)
          .set({ deletedAt: now, updatedAt: now })
          .where(
            and(
              inArray(treatmentCurricula.id, ids),
              eq(treatmentCurricula.isListing, true),
              isNull(treatmentCurricula.deletedAt),
            ),
          );
      });

      await audit.record({
        actorId: req.user?.id ?? null,
        action: 'delete',
        entity: 'treatment_curricula',
        entityId: `bulk:${ids.length}`,
        metadata: { ids, count: ids.length, listing: true },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });

      res.status(204).send();
    }),
  );

  return router;
}
