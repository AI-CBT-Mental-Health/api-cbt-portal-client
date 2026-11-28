import { Router } from 'express';
import { invalidateReportsAfterWrite } from '../core/cache/writeCacheInvalidation.js';
import type { NextFunction, Request, Response } from 'express';
import { createAuthRouter } from '../modules/auth/presentation/auth.routes.js';
import { createContentRouter } from '../modules/content/presentation/content.routes.js';
import { createContentAdminRouter } from '../modules/content/presentation/contentAdmin.routes.js';
import { createCoursesAdminRouter } from '../modules/content/presentation/coursesAdmin.routes.js';
import { createCounselorsRouter } from '../modules/counselors/presentation/counselors.routes.js';
import { createIntakeRouter } from '../modules/intake/presentation/intake.routes.js';
import { createClientsRouter } from '../modules/clients/presentation/clients.routes.js';
import { createTreatmentRouter } from '../modules/treatment/presentation/treatment.routes.js';
import { createTherapySessionsRouter } from '../modules/therapy-sessions/presentation/sessions.routes.js';
import { createQuizRouter } from '../modules/quiz/presentation/quiz.routes.js';
import { createCrisisRouter } from '../modules/crisis/presentation/crisis.routes.js';
import { createAlertsRouter } from '../modules/alerts/presentation/alerts.routes.js';
import { createAuditRouter } from '../modules/audit/presentation/audit.routes.js';
import { createDashboardRouter } from '../modules/dashboard/presentation/dashboard.routes.js';
import { createAdminsRouter } from '../modules/admin/presentation/admins.routes.js';
import { createAdminSessionsRouter } from '../modules/admin/presentation/adminSessions.routes.js';
import { createAdminReportsRouter } from '../modules/admin/presentation/adminReports.routes.js';
import { createAdminUsersRouter } from '../modules/admin/presentation/users.routes.js';
import { createAdminUserDetailRouter } from '../modules/admin/presentation/userDetail.routes.js';
import { createRateLimitAdminRouter } from '../modules/admin/presentation/rateLimitAdmin.routes.js';
import { createExercisesRouter } from '../modules/exercises/presentation/exercises.routes.js';
import { createAiRouter } from '../modules/ai/presentation/ai.routes.js';
import { createSoapDraftRouter } from '../modules/ai/presentation/soapDraft.routes.js';
import { createAssistantRouter } from '../modules/ai/presentation/assistant.routes.js';
import { createConnectionRequestsRouter } from '../modules/connection-requests/presentation/connectionRequests.routes.js';
import { createSessionRoomRouter } from '../modules/session-room/presentation/session-room.routes.js';
import { createChatRouter } from '../modules/chat/presentation/chat.routes.js';
import { createCryptoRouter } from '../modules/crypto/presentation/crypto.routes.js';
import { createNotificationsRouter } from '../modules/notifications/presentation/notifications.routes.js';
import { createAccountRouter } from '../modules/account/presentation/account.routes.js';
import { createUploadsRouter } from '../modules/uploads/presentation/uploads.routes.js';
import { createHandoutCatalogRouter } from '../modules/handout-catalog/presentation/handoutCatalog.routes.js';
import {
  createHomeVideosAdminRouter,
  createHomeVideosPublicRouter,
} from '../modules/home-videos/presentation/homeVideos.routes.js';
import { csrfProtection } from '../modules/auth/presentation/cookieAuth.js';
import { getRedis } from '../core/cache/index.js';
import { pingDb, type Db } from '../database/db.js';

/**
 * Gom toan bo router v1.
 *
 * ## Pha 5 — TypeORM đã gỡ hoàn toàn
 *
 * Trước đây hàm nhận **cả hai** client (`dataSource` TypeORM phục vụ module
 * chưa migrate, `db` Drizzle phục vụ module đã migrate). Nay toàn bộ module
 * đã dùng Drizzle → chỉ còn `db`.
 */
export function createV1Router(db: Db): Router {
  const router = Router();

  // CSRF guard dat TRUOC cac route, dung chung cho toan bo v1.
  // Chi GET/HEAD/OPTIONS duoc bo qua (mac dinh cua `ignoredMethods`);
  // danh sach mien nam trong `cookieAuth.ts`.
  router.use(csrfProtection);
  router.use(invalidateReportsAfterWrite);

  // Health — public, khong can auth
  router.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  router.get('/health/ready', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      /**
       * Pha 5 — chỉ còn **một** client DB (Drizzle), nên `checks.database`
       * đánh giá trực tiếp `pingDb()`. Trước đây có 2 chỉ số song song
       * (`database` = TypeORM, `drizzle` = Drizzle); nay đã hợp nhất.
       *
       * `pingDb()` tự nuốt lỗi và trả boolean → không throw ở đây.
       */
      const checks: Record<string, string> = {
        database: (await pingDb()) ? 'connected' : 'disconnected',
      };

      // Redis: best-effort, khong block 503. Khi REDIS_ENABLED=false tra
      // 'disabled' (coi nhu connected). Khi Redis down chi log warning qua
      // cacheGet/Set fail; route van 200 de K8s/load balancer khong restart
      // pod vi cache (Best-effort, DB la source of truth).
      const r = await getRedis();
      if (!r) {
        checks.redis = 'disabled';
      } else {
        try {
          await r.ping();
          checks.redis = 'connected';
        } catch {
          checks.redis = 'disconnected';
        }
      }
      const isReady = checks.database === 'connected';
      res.status(isReady ? 200 : 503).json({
        status: isReady ? 'ok' : 'degraded',
        ...checks,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * Redis-only health probe — tra 200 khi Redis LIVE hoac tắt cố ý
   * (`REDIS_ENABLED=false`), 503 khi Redis down that su.
   *
   * Phan tach khoi /health/ready de monitoring tool (Datadog/Loki/Uptime
   * Kuma) theo doi rieng cache layer ma khong bi anh huong boi DB status.
   * Bao gom latency ms de canh bao khi PING bi cham (vi du: Redis tre
   * do memory fragmentation, hoac network jitter).
   */
  router.get('/health/redis', async (_req: Request, res: Response) => {
    const r = await getRedis();
    if (!r) {
      // REDIS_ENABLED=false: tra 200 de khong alert, body ghi ro ly do
      // de operator biet Redis dang bi tat co y.
      res.status(200).json({ status: 'ok', redis: 'disabled' });
      return;
    }
    const start = Date.now();
    try {
      await r.ping();
      res.status(200).json({
        status: 'ok',
        redis: 'connected',
        latencyMs: Date.now() - start,
      });
    } catch (err) {
      res.status(503).json({
        status: 'degraded',
        redis: 'disconnected',
        error: (err as Error).message,
      });
    }
  });

  // 11 resource GET public — khop 1-1 voi ten file trong public/data cua frontend
  router.use('/', createContentRouter(db));
  // Route GHI noi dung. Mount rieng o /content-admin de tranh conflict voi
  // GET router o tren (Express 5 merge stack ky hon Express 4 khi 2 router
  // cung prefix '/' lien tiep). Caller FE them `/content-admin` prefix.
  router.use('/content-admin', createContentAdminRouter(db));
  router.use('/counselors', createCounselorsRouter(db));
  // Intake — đánh giá ban đầu. Mount TRƯỚC `/clients` vì có route
  // `/intake/clients/:clientId` (duyệt của supervisor).
  router.use('/intake', createIntakeRouter(db));
  router.use('/clients', createClientsRouter(db));
  router.use('/curricula', createTreatmentRouter(db));
  router.use('/schedule', createTherapySessionsRouter(db));
  router.use('/quizzes', createQuizRouter(db));
  router.use('/crisis', createCrisisRouter(db));
  router.use('/alerts', createAlertsRouter(db));
  router.use('/dashboard', createDashboardRouter(db));
  router.use('/audit', createAuditRouter(db));
  router.use('/admins', createAdminsRouter(db));
  // Admin — thong ke + danh sach phien dieu tri (Phase 6).
  router.use('/admin/sessions', createAdminSessionsRouter(db));
  router.use('/admin/reports', createAdminReportsRouter(db));
  router.use('/admin/users', createAdminUsersRouter(db));
  // User detail + PATCH + audit (Phase 5 — Admin Users Detail).
  // Cùng prefix `/admin/users` với list router phía trên — Express hợp nhất
  // path `:id` vào cùng router cha, không cần mount lại.
  router.use('/admin/users', createAdminUserDetailRouter(db));
  // Admin runtime toggle: disable rate-limit tam thoi (general / auth / clinical).
  router.use('/admin/rate-limit', createRateLimitAdminRouter(db));
  router.use('/exercises', createExercisesRouter(db));
  router.use('/ai', createAiRouter());
  router.use('/ai', createAssistantRouter(db));
  router.use('/ai', createSoapDraftRouter(db));
  router.use('/sessions', createSessionRoomRouter(db));
  router.use('/auth', createAuthRouter(db));
  router.use('/connection-requests', createConnectionRequestsRouter(db));
  router.use('/chat', createChatRouter(db));
  router.use('/crypto', createCryptoRouter(db));
  router.use('/notifications', createNotificationsRouter(db));
  router.use('/account', createAccountRouter(db));
  router.use('/uploads', createUploadsRouter());
  router.use('/handout-catalog', createHandoutCatalogRouter(db));
  // Public: video giới thiệu trên landing.
  router.use('/home-videos', createHomeVideosPublicRouter(db));
  // Admin: CRUD cùng prefix `/content-admin` với các resource khác.
  router.use('/content-admin/home-videos', createHomeVideosAdminRouter(db));
  // Admin: CRUD chương trình giảng dạy landing. Chương trình giảng dạy đã gộp vào `treatment_curricula`
  // (Phase E, `is_listing = 1`) nên write path nằm ở router riêng, không dùng
  // allowlist bảng 1-1 của `contentAdmin.routes.ts`.
  router.use('/content-admin/courses', createCoursesAdminRouter(db));

  return router;
}
