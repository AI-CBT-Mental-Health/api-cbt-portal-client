/**
 * Server bootstrap.
 *
 * Trach nhiem:
 * 1. Nap `.env` (dotenv) TRUOC moi import config.
 * 2. Khoi tao Drizzle client (pool lazy — chi fail-fast neu config sai).
 * 3. Tao Express app + HTTP server.
 * 4. Khoi dong socket.io cung http server.
 * 5. Graceful shutdown: dong socket.io + HTTP truoc, dong DB sau.
 */
import 'dotenv/config';
import type { Server as HttpServer } from 'node:http';
import { createServer } from 'node:http';
import { and, eq, isNotNull, isNull, lte } from 'drizzle-orm';
import { createApp } from './app.js';
import { closeDb, getDbSync, pingDb } from './database/db.js';
import { logger } from './core/logger/logger.js';
import { env, isProduction, corsOrigins } from './config/env.js';
import { ChatService } from './modules/chat/domain/chatService.js';
import { createChatSocket } from './modules/chat/infrastructure/chatSocket.js';
import { startRaceTimeoutCron, stopRaceTimeoutCron } from './modules/connection-requests/application/raceTimeoutCron.js';
// `createNotificationsRouter` chi import o app.ts (mount vao v1 router);
// server.ts khong can dung truc tiep. Comment de tranh unused-var warning.
import { bindInAppChannel } from './modules/notifications/infrastructure/inAppChannel.js';
import { initEmailChannel } from './modules/notifications/infrastructure/emailChannel.js';
import { initWebPushChannel } from './modules/notifications/infrastructure/webPushChannel.js';
import { waitUntilRedisConnected } from './core/cache/index.js';
import { startReminderCron, stopReminderCron } from './modules/notifications/application/reminderCron.js';
import { startRetentionCron, stopRetentionCron } from './modules/retention/application/retentionCron.js';
import { startDeletionCron, stopDeletionCron } from './modules/account/application/deletionCron.js';
import { closeRedis, startPeriodicLog, stopPeriodicLog } from './core/cache/index.js';
import {
  refreshRateLimitConfig,
  setRateLimitState,
} from './core/http/rateLimitConfig.js';
import {
  setDefaultDb,
} from './core/http/rateLimitConfigDbLoader.js';
import {
  RATE_LIMIT_KEYS,
  type RateLimitKey,
} from './database/rateLimitKeys.js';
import { rateLimitSettings } from './database/drizzle/schema.js';
import { AuditService } from './modules/audit/application/AuditService.js';
import { getRedis } from './core/cache/redisClient.js';

async function bootstrap(): Promise<void> {
  // env.ts tu parse process.env va fail-fast neu secret sai.
  logger.info(
    { env: env.NODE_ENV, port: env.PORT, prefix: env.API_PREFIX, db: `${env.DB_HOST}/${env.DB_NAME}` },
    'Starting MIND API',
  );

  /**
   * Fail-fast: app không thể phục vụ request nào nếu chưa có DB.
   *
   * `pingDb()` mở thật 1 connection để xác nhận config đúng TRƯỚC khi
   * nhận request — trước đây `DataSource.initialize()` (TypeORM) giữ
   * vai trò này. Pool Drizzle lazy nên `getDbSync()` chỉ trả client,
   * không chứng minh được kết nối còn sống.
   *
   * `pingDb()` trả `boolean` (nuốt lỗi + log) chứ không throw — nên phải
   * tự kiểm tra kết quả, không được `try/catch`.
   */
  if (!(await pingDb())) {
    logger.error('Database connection failed');
    process.exit(1);
  }
  logger.info('Database connected successfully');

  const app = createApp(getDbSync());

  // Tao HTTP server de socket.io co the lang nghe cung port
  const httpServer: HttpServer = createServer(app);

  // ─── Redis (wait until connected before accepting requests) ─────────────────
  try {
    await waitUntilRedisConnected(10_000);
  } catch (err) {
    logger.warn({ err }, 'Redis did not connect in time; starting anyway (best-effort)');
  }

  // ─── Rate-limit runtime config (3-tier cache) ──────────────────────────────
  // Set default Db cho `loadFromDb` lazy loader, sau do refresh
  // hot cache tu Redis (fallback DB neu Redis miss). Fail-open neu fail.
  setDefaultDb(getDbSync());
  try {
    await refreshRateLimitConfig();
    logger.info({ states: RATE_LIMIT_KEYS.map((k) => k) }, 'rate-limit hot cache ready');
  } catch (err) {
    logger.warn({ err }, 'rate-limit initial refresh failed (will use defaults)');
  }

  // Polling 30s: giữ hot cache đồng bộ giữa cac Node instance.
  // Multi-instance setup cần polling (pub/sub là extra complexity chưa cần).
  const rlRefreshTimer = setInterval(() => {
    void refreshRateLimitConfig().catch((err: unknown) => {
      logger.warn({ err: (err as Error).message }, 'rate-limit periodic refresh failed');
    });
  }, 30_000);
  rlRefreshTimer.unref();

  // Auto-expire worker (60s/lan): nếu `expires_at` qua khu, set is_disabled=0
  // và clear hot cache + Redis key. Ghi audit log hành động auto.
  const rlExpireTimer = setInterval(() => {
    void runRateLimitAutoExpire().catch((err: unknown) => {
      logger.warn({ err: (err as Error).message }, 'rate-limit auto-expire worker failed');
    });
  }, 60_000);
  rlExpireTimer.unref();

  httpServer.listen(env.PORT, () => {
    logger.info(`API ready at http://localhost:${env.PORT}${env.API_PREFIX}`);
    logger.info(`Swagger at http://localhost:${env.PORT}/api/docs`);
    logger.info(`WebSocket at ws://localhost:${env.PORT}/chat`);
  });

  // ─── Socket.io ──────────────────────────────────────────────────────────────
  const chatService = new ChatService(getDbSync());
  const chatIo = createChatSocket({
    httpServer,
    db: getDbSync(),
    chatService,
    corsOrigins,
  });
  logger.info('Socket.io started at /chat');

  // ─── Notification channels (Phase 9) ────────────────────────────────────
  bindInAppChannel(chatIo);
  initEmailChannel();
  try {
    initWebPushChannel();
  } catch (err) {
    logger.error({ err }, 'Web-push channel init failed, continuing without push');
  }
  logger.info('Notification channels started (in-app + email + web-push if configured)');

  // ─── Race timeout cron ──────────────────────────────────────────────────────
  startRaceTimeoutCron(getDbSync());

  // ─── Reminder cron (Phase 9) ──────────────────────────────────────────────
  startReminderCron(getDbSync());

  // ─── Retention cron (Phase 10) ─────────────────────────────────────────────
  startRetentionCron(getDbSync());
  startDeletionCron(getDbSync());

  // ─── Redis periodic stats log (1h/lan) ─────────────────────────────
  // Log 1 dong JSON gom hitRate, vndSpentMonth, opCountMonth de monitoring
  // tool (Datadog/Loki) scrape tu log stream. Clear khi shutdown.
  startPeriodicLog();

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'Shutting down server...');

    // Dung cron + timer truoc
    stopDeletionCron();
    stopRetentionCron();
    stopReminderCron();
    stopRaceTimeoutCron();
    stopPeriodicLog();
    clearInterval(rlRefreshTimer);
    clearInterval(rlExpireTimer);

    // Dong socket.io (co the dang publish)
    void chatIo.close();

    // Dong Redis SAU socket.io (tranh race), TRUOC HTTP server (request
    // dang xu ly co the goi cacheGet cuoi cung).
    void closeRedis().finally(() => {
      // Dong HTTP server
      void httpServer.close(() => {
        // Dong Drizzle pool SAU cùng — mọi request đã dừng, cron đã clear,
        // không còn ai giữ connection nào để bị cut giữa chừng.
        void closeDb()
          .catch((err: unknown) => {
            logger.warn({ err }, 'Drizzle pool close failed');
          })
          .finally(() => {
            logger.info('Database connection closed');
            process.exit(0);
          });
      });
    });

    // Khong cho request treo lam server khong tat duoc.
    setTimeout(() => {
      logger.error('Force exit after 10s');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  process.on('unhandledRejection', (reason: unknown) => {
    logger.error({ err: reason }, 'Unhandled promise rejection');
    if (isProduction) process.exit(1);
  });
}

void bootstrap();

/**
 * Auto-expire worker: Neu row `rate_limit_settings.expires_at` da qua khu
 * ma van `is_disabled=1` → set `is_disabled=0`, clear Redis + hot cache,
 * ghi audit log. Chay 60s/lan (rate refresh qua setInterval o bootstrap).
 *
 * Dùng `getDbSync()` thay `AppDataSource.query()` — lấy client 1 lần rồi
 * tái dùng cho cả vòng lặp, tránh gọi `getDbSync()` mỗi row.
 */
async function runRateLimitAutoExpire(): Promise<void> {
  const db = getDbSync();
  const now = new Date().toISOString();

  // `expiresAt` là `datetime2` bind dạng chuỗi ISO — cột này lưu UTC nên
  // so sánh chuỗi trực tiếp vẫn đúng thứ tự thời gian.
  const expired = await db
    .select({
      settingKey: rateLimitSettings.settingKey,
      disabledBy: rateLimitSettings.disabledBy,
      disabledReason: rateLimitSettings.disabledReason,
    })
    .from(rateLimitSettings)
    .where(
      and(
        eq(rateLimitSettings.isDisabled, true),
        isNotNull(rateLimitSettings.expiresAt),
        lte(rateLimitSettings.expiresAt, now),
        isNull(rateLimitSettings.deletedAt),
      ),
    );

  if (expired.length === 0) return;

  const audit = new AuditService(db);
  for (const row of expired) {
    const k = row.settingKey as RateLimitKey;
    await db
      .update(rateLimitSettings)
      .set({
        isDisabled: false,
        disabledReason: null,
        disabledBy: null,
        expiresAt: null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(rateLimitSettings.settingKey, k));

    setRateLimitState(k, { isDisabled: false, expiresAt: null });
    const r = await getRedis();
    if (r) {
      try {
        await r.del(`ratelimit:config:${k}`);
      } catch {
        // ignore — hot cache + DB đã được update.
      }
    }
    await audit.record({
      actorId: null,
      action: 'auto_enable_rate_limit',
      entity: 'rate_limit_settings',
      entityId: k,
      metadata: { reason: 'expires_at reached', previous: row.disabledReason },
      ipAddress: null,
      userAgent: 'system:auto-expire-worker',
    });
    logger.info({ key: k }, 'rate-limit auto re-enabled (expires_at reached)');
  }
}
