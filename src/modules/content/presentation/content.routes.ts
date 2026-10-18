import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { asyncHandler } from '../../../core/http/validate.js';
import { maskFullName } from '../../../core/format/identityMask.js';
import { ContentService } from '../application/ContentService.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { QuizQuestion } from '../../../database/entities/index.js';

/** Shape of a how-it-works step returned to the client. */
interface HowItWorksStepDto {
  id: string;
  position: number;
  title: string;
  description: string | null;
  icon: string | null;
  step: number; // 1-based, not stored in DB
}

/**
 * Noi dung public (marketing) — 11 resource GET.
 *
 * Ten duong dan khop 1-1 voi ten file trong `cbt-portal-client/public/data/`
 * de frontend chi can doi adapter tu `fetch('/data/x.json')` sang
 * `GET /api/v1/x`.
 *
 * Luu y: `/clients`, `/alerts`, `/counselors`, `/schedule`, `/exercises`,
 * `/moods`, `/therapy-sessions`, `/admins` KHONG o day — chung duoc mount boi
 * module rieng de co the bao ve bang `requireAuth` + `roleGuard`.
 */
export function createContentRouter(dataSource: DataSource): Router {
  const router = Router();
  const service = new ContentService(dataSource);

  const resource = (
    path: string,
    table: string,
    key: string,
    options?: { relations?: Record<string, boolean>; where?: Record<string, unknown> },
  ): void => {
    router.get(
      path,
      asyncHandler(async (_req, res) => {
        const result = await service.list<typeof key, unknown>(table, key, options);
        res.json(result);
      }),
    );
  };

  // HowItWorks: DB luu `position` (0-based) nhung FE render số bước 1-based.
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
      const result = await service.list<'testimonials', TestimonialDto>('testimonials', 'testimonials');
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
  resource('/handouts', 'handout_definitions', 'handouts');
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
      const repo = dataSource.getRepository(QuizQuestion);
      const rows = await repo
        .createQueryBuilder('q')
        .where('q.quiz_id IS NULL')
        .andWhere('(q.scope = :global OR q.createdById = :actorId)', {
          global: 'global',
          actorId,
        })
        .orderBy('q.created_at', 'DESC')
        .getMany();

      // Map sang shape mà FE `useQuestionBank` đang expect — giống hàm
      // `toBankQuestion` trong contentAdmin.routes.ts. Inline ở đây thay vì
      // import để tránh coupling giữa 2 router.
      const questions = rows.map((q) => {
        const payload = q.payload ?? {};
        return {
          id: q.id,
          type: q.type,
          prompt: q.prompt,
          points: q.points,
          explanation: q.explanation,
          topic: q.topic,
          scope: q.scope,
          createdBy: q.createdById ?? null,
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
