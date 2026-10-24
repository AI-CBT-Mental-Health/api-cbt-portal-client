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
import { and, desc, eq, isNull, or } from 'drizzle-orm';

import { asyncHandler } from '../../../core/http/validate.js';
import { maskFullName } from '../../../core/format/identityMask.js';
import { ContentService, type ContentTableName } from '../application/ContentService.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { type Db } from '../../../database/db.js';
import { quizQuestions } from '../../../database/drizzle/schema.js';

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
      asyncHandler(async (_req, res) => {
        const result = await service.list<TTable, string, unknown>(table, key);
        res.json(result);
      }),
    );
  };

  // HowItWorks: DB luu `position` (0-based) nhug FE render số bước 1-based.
  // Map tại đây để client không phải tự tính lại và không phụ thuộc schema entity.
  router.get(
    '/how-it-works',
    asyncHandler(async (_req, res) => {
      /** @type {{ steps?: HowItWorksStepDto[] }} */
      const result = await service.list('how_it_works', 'steps');
      const steps = (result.steps ?? []).map((s, i) => ({ ...(s as HowItWorksStepDto), step: i + 1 }));
      res.json({ ...result, steps });
    }),
  );

  // Testimonials: route riêng để mask tên + avatar. Lý do: route này là public
  // marketing, hiển thị cho cả anonymous. Tên thật + ảnh thật của "thân chủ" có
  // thể bị scrape, nên che tại API. Phải đặt TRƯỚC `resource('/testimonials', ...)`
  // để Express khớp path này trước handler generic.
  // Staff/admin vẫn xem full qua content admin / DB tool nếu cần moderation.
  router.get(
    '/testimonials',
    asyncHandler(async (_req, res) => {
      type TestimonialDto = {
        id: string;
        name: string;
        role: string | null;
        content: string | null;
        rating: number;
        avatar: string | null;
        imagePublicId: string | null;
      };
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
      res.json({ ...result, testimonials });
    }),
  );

  resource('/articles', 'articles', 'articles');
  resource('/courses', 'courses', 'courses');
  resource('/crisis-resources', 'crisis_resources', 'hotlines');
  resource('/handouts', 'handouts', 'handouts');
  resource('/faq', 'faq', 'faqs');
  resource('/partners', 'partners', 'partners');
  resource('/stats', 'platform_stats', 'stats');
  // Lưu ý: '/testimonials' đã được khai báo riêng phía trên để mask tên/avatar.
  resource('/curriculum-templates', 'curriculum_templates', 'templates');

  // Question bank — chỉ đọc. Counselor cần xem câu hỏi trong kho chung +
  // câu cá nhân để dùng khi soạn quiz (BankPicker gọi endpoint này).
  // Ghi (POST/PUT/DELETE) vẫn qua /content-admin/question-bank để giữ
  // ownership guard chặt hơn. Đây là pattern giống các resource GET khác
  // trong router này (articles, faq, ...) — mount chung `/` cho public read.
  router.get(
    '/question-bank',
    requireAuth,
    roleGuard('therapist', 'supervisor', 'admin'),
    asyncHandler(async (req, res) => {
      const actorId = req.user!.id;

      // `quiz_id IS NULL` = câu trong kho chung, không thuộc quiz nào.
      // `(scope = 'global' OR created_by = actorId)` = thấy câu chung **và**
      // câu cá nhân của chính mình — không thấy câu của counselor khác.
      //
      // `isNull(deletedAt)` thay cho `@DeleteDateColumn` của TypeORM.
      const rows = await db
        .select()
        .from(quizQuestions)
        .where(
          and(
            isNull(quizQuestions.quizId),
            isNull(quizQuestions.deletedAt),
            or(eq(quizQuestions.scope, 'global'), eq(quizQuestions.createdBy, actorId)),
          ),
        )
        .orderBy(desc(quizQuestions.createdAt));

      // `payload` là cột `ntext` (TypeORM khai báo `simple-json` nên client
      // từng nhận object) → parse tại đây để khớp shape cũ.
      const questions = rows.map((q) => {
        const payload = parseJsonObject(q.payload);
        return {
          id: q.id,
          type: q.type,
          prompt: q.prompt,
          points: q.points,
          explanation: q.explanation,
          topic: q.topic,
          scope: q.scope,
          // Entity TypeORM gọi cột này là `createdById`; FE đọc `createdBy`.
          createdBy: q.createdBy ?? null,
          status: (payload.status as string) ?? 'published',
          clonedFrom: (payload.clonedFrom as string) ?? null,
          ...payload,
        };
      });
      res.json({ questions });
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
function parseJsonObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}