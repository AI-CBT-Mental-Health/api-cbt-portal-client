import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { asyncHandler } from '../../../core/http/validate.js';
import { ContentService } from '../application/ContentService.js';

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

  resource('/articles', 'articles', 'articles');
  resource('/courses', 'courses', 'courses');
  resource('/crisis-resources', 'crisis_resources', 'hotlines');
  resource('/handouts', 'handout_definitions', 'handouts');
  resource('/faq', 'faq', 'faqs');
  resource('/partners', 'partners', 'partners');
  resource('/stats', 'platform_stats', 'stats');
  resource('/testimonials', 'testimonials', 'testimonials');
  resource('/curriculum-templates', 'curriculum_templates', 'templates');

  return router;
}
