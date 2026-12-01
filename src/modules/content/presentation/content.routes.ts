/**
 * Noi dung public (marketing) — resource GET.
 *
 * Ten duong dan khop 1-1 voi ten file trong `cbt-portal-client/public/data/`
 * de frontend chi can doi adapter tu `fetch('/data/x.json')` sang
 * `GET /api/v1/x`.
 *
 * Luu y: `/clients`, `/alerts`, `/counselors`, `/schedule`, `/exercises`,
 * `/moods`, `/therapy-sessions`, `/admins` KHONG o day — chung duoc mount boi
 * module rieng de co the bao ve bang `requireAuth` + `roleGuard`.
 *
 * ## Pha 3 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`; đọc bảng qua `ContentService` (allowlist
 * tên bảng → table object của schema Drizzle).
 *
 * Shape trả về **không đổi**: TypeORM trả key là tên property entity, schema
 * Drizzle sinh từ `drizzle-kit pull` dùng đúng tên property đó (chỉ khác tên
 * cột trong DB), nên client không cần sửa adapter.
 */
import { Router } from 'express';
import { and, asc, count, desc, eq, isNull } from 'drizzle-orm';

import { asyncHandler } from '../../../core/http/validate.js';
import { cachedRead } from '../../../core/cache/index.js';
import { maskFullName } from '../../../core/format/identityMask.js';
import { ContentService, type ContentTableName } from '../application/ContentService.js';

import { type Db } from '../../../database/db.js';
import { treatmentCurricula } from '../../../database/drizzle/schema.js';

/** Shape of a how-it-works step returned to the client. */
interface HowItWorksStepDto {
  id: string;
  position: number;
  title: string;
  description: string | null;
  icon: string | null;
  step: number; // 1-based, not stored in DB
}

export function createContentRouter(db: Db): Router {
  const router = Router();
  const service = new ContentService(db);

  /**
   * Đăng ký GET resource theo tên bảng + key envelope.
   *
   * `table` phải có trong allowlist của `ContentService`, nếu không service
   * ném lỗi ngay khi request tới — an toàn hơn là im lặng đọc bảng khác.
   *
   * Kiểu `TTable extends ContentTableName` khiến TS **báo lỗi compile** khi
   * route truyền sai tên bảng. Trước đây tham số là `string` nên
   * `resource('/handouts', 'handout_definitions', ...)` (tên bảng thật trong DB
   * thay vì key trong allowlist) chỉ nổ 500 lúc chạy — đã xảy ra 1 lần thật.
   */
  const resource = <TTable extends ContentTableName>(
    path: string,
    table: TTable,
    key: string,
  ): void => {
    router.get(
      path,
      asyncHandler(async (req, res) => {
        if (req.query['page'] !== undefined) {
          const page = Math.max(1, Math.min(1000000, Number(req.query['page']) || 1));
          const limit = Math.max(1, Math.min(200, Number(req.query['limit']) || 50));
          res.json(
            await service.listPage(table, key, page, limit, req.query['published'] === 'true'),
          );
          return;
        }
        const load = () => service.list<TTable, string, unknown>(table, key);
        const result =
          table === 'crisis_resources' || table === 'handouts'
            ? await load()
            : (await cachedRead(`v1:content:${table}:list`, load, 600)).data;
        res.json(result);
      }),
    );
  };

  // HowItWorks: DB luu `position` (0-based) nhug FE render số bước 1-based.
  // Map tại đây để client không phải tự tính lại và không phụ thuộc schema entity.
  router.get(
    '/how-it-works',
    asyncHandler(async (req, res) => {
      if (req.query['page'] !== undefined) {
        const page = Math.max(1, Math.min(1000000, Math.floor(Number(req.query['page']) || 1)));
        const limit = Math.max(1, Math.min(200, Math.floor(Number(req.query['limit']) || 50)));
        const result = await service.listPage('how_it_works', 'steps', page, limit);
        res.json({
          ...result,
          steps: result['steps'].map((step, index) => ({
            ...step,
            step: (page - 1) * limit + index + 1,
          })),
        });
        return;
      }
      /** @type {{ steps?: HowItWorksStepDto[] }} */
      const { data } = await cachedRead(
        'v1:content:how_it_works:list',
        async () => {
          const result = await service.list('how_it_works', 'steps');
          const steps = (result.steps ?? []).map((s, i) => ({
            ...(s as HowItWorksStepDto),
            step: i + 1,
          }));
          return { ...result, steps };
        },
        600,
      );
      res.json(data);
    }),
  );

  // Testimonials: route riêng để mask tên + avatar. Lý do: route này là public
  // marketing, hiển thị cho cả anonymous. Tên thật + ảnh thật của "thân chủ" có
  // thể bị scrape, nên che tại API. Phải đặt TRƯỚC `resource('/testimonials', ...)`
  // để Express khớp path này trước handler generic.
  // Staff/admin vẫn xem full qua content admin / DB tool nếu cần moderation.
  router.get(
    '/testimonials',
    asyncHandler(async (req, res) => {
      if (req.query['page'] !== undefined) {
        const page = Math.max(1, Math.min(1000000, Math.floor(Number(req.query['page']) || 1)));
        const limit = Math.max(1, Math.min(200, Math.floor(Number(req.query['limit']) || 50)));
        const result = await service.listPage('testimonials', 'testimonials', page, limit);
        res.json({
          ...result,
          testimonials: result['testimonials'].map((item) => ({
            ...item,
            name: maskFullName(typeof item.name === 'string' ? item.name : '') ?? '',
            avatar: null,
            imagePublicId: null,
          })),
        });
        return;
      }
      type TestimonialDto = {
        id: string;
        name: string;
        role: string | null;
        content: string | null;
        rating: number;
        avatar: string | null;
        imagePublicId: string | null;
      };
      const { data } = await cachedRead(
        'v1:content:testimonials:masked',
        async () => {
          const result = await service.list<'testimonials', 'testimonials', TestimonialDto>(
            'testimonials',
            'testimonials',
          );
          const testimonials = (result.testimonials ?? []).map((t: TestimonialDto) => ({
            ...t,
            name: maskFullName(t.name) ?? '',
            avatar: null,
            imagePublicId: null,
          }));
          return { ...result, testimonials };
        },
        600,
      );
      res.json(data);
    }),
  );

  resource('/articles', 'articles', 'articles');
  resource('/crisis-resources', 'crisis_resources', 'hotlines');
  resource('/handouts', 'handouts', 'handouts');
  resource('/faq', 'faq', 'faqs');
  resource('/partners', 'partners', 'partners');
  resource('/stats', 'platform_stats', 'stats');
  // Lưu ý: '/testimonials' đã được khai báo riêng phía trên để mask tên/avatar.

  /**
   * GET /api/v1/courses — chương trình giảng dạy landing (marketing) cho trang chủ.
   *
   * Phase E: bảng `courses` đã bị gộp vào `treatment_curricula` với cột
   * `is_listing = 1`. Route này đọc trực tiếp bảng đó và trả về **đúng shape
   * cũ** để FE landing (`useCourses` → `CoursesTabs`) không phải sửa.
   *
   * `outcomes` là cột `ntext` JSON → parse thành mảng string.
   * `sessions` (số buổi) lấy từ `session_count`; `duration` là nhãn hiển thị
   * (`duration_label`).
   */
  router.get(
    '/courses',
    asyncHandler(async (req, res) => {
      const paged = req.query['page'] !== undefined;
      const page = Math.max(1, Math.min(1000000, Math.floor(Number(req.query['page']) || 1)));
      const limit = Math.max(1, Math.min(200, Math.floor(Number(req.query['limit']) || 50)));
      const where = and(
        isNull(treatmentCurricula.deletedAt),
        eq(treatmentCurricula.isListing, true),
      );
      const query = db
        .select()
        .from(treatmentCurricula)
        .where(where)
        .orderBy(
          desc(treatmentCurricula.featured),
          asc(treatmentCurricula.createdAt),
          asc(treatmentCurricula.id),
        );
      const rows = await (paged ? query.offset((page - 1) * limit).fetch(limit) : query);
      const [totals] = paged
        ? await db.select({ total: count() }).from(treatmentCurricula).where(where)
        : [];

      const courses = rows.map((c) => ({
        id: c.id,
        title: c.title,
        subtitle: c.subtitle,
        image: c.image,
        imagePublicId: c.imagePublicId,
        price: c.price,
        priceLabel: c.priceLabel,
        originalPrice: c.originalPrice,
        category: c.category,
        level: c.level,
        description: c.summary,
        outcomes: parseJsonArray<string>(c.outcomes),
        duration: c.durationLabel,
        sessions: c.sessionCount,
        certificate: c.certificate,
        featured: c.featured,
        counselorId: c.marketingCounselorId,
      }));

      res.json({
        courses,
        ...(paged
          ? {
              total: Number(totals?.total ?? 0),
              page,
              limit,
              hasMore: page * limit < Number(totals?.total ?? 0),
            }
          : {}),
      });
    }),
  );

  return router;
}

/**
 * `ntext` chứa JSON → object.
 *
 * Nuốt lỗi parse và trả `{}`: câu hỏi hỏng payload không được làm sập
 * endpoint của cả kho câu hỏi — bank picker sẽ render được phần còn lại.
 */

/**
 * `ntext` chứa JSON array → mảng string.
 *
 * Nuốt lỗi parse và trả `[]` — chương trình giảng dạy landing thiếu `outcomes` vẫn render
 * được (mảng rỗng), không làm sập trang chủ.
 */
function parseJsonArray<T>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}
