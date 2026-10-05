import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { asyncHandler } from '../../../core/http/validate.js';
import { ContentService } from '../application/ContentService.js';

/**
 * Noi dung public (marketing) — 12 resource GET.
 *
 * Ten duong dan khop 1-1 voi ten file trong `cbt-portal-client/public/data/`
 * de frontend chi can doi adapter tu `fetch('/data/x.json')` sang
 * `GET /api/v1/x`.
 *
 * Luu y: `/clients`, `/alerts`, `/counselors`, `/schedule`, `/exercises`,
 * `/moods`, `/therapy-sessions` KHONG o day — chung duoc mount boi module
 * rieng de co the bao ve bang roleGuard.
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

  resource('/articles', 'articles', 'articles');
  resource('/courses', 'courses', 'courses');
  resource('/crisis-resources', 'crisis_resources', 'hotlines');
  resource('/handouts', 'handout_definitions', 'handouts');
  resource('/question-bank', 'quiz_questions', 'questions', { where: { scope: 'global' } });
  resource('/faq', 'faq', 'faqs');
  resource('/how-it-works', 'how_it_works', 'steps');
  resource('/partners', 'partners', 'partners');
  resource('/stats', 'platform_stats', 'stats');
  resource('/testimonials', 'testimonials', 'testimonials');
  resource('/curriculum-templates', 'curriculum_templates', 'templates');
  resource('/admins', 'admin_profiles', 'admins');

  return router;
}
