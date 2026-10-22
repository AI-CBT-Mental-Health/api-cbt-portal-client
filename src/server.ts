/**
 * Server bootstrap.
 *
 * Trach nhiem:
 * 1. Nap `.env` (dotenv) TRUOC moi import config.
 * 2. Khoi tao DataSource (synchronize: false — chi migration moi tao bang).
 * 3. Tao Express app + HTTP server.
 * 4. Khoi dong socket.io cung http server.
 * 5. Graceful shutdown: dong socket.io + HTTP truoc, dong DB sau.
 */
import 'dotenv/config';
import type { Server as HttpServer } from 'node:http';
import { createServer } from 'node:http';
import { createApp } from './app.js';
import { AppDataSource } from './database/database.js';
import { closeDb, getDb } from './database/db.js';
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
  setDefaultDataSource,
} from './core/http/rateLimitConfigDbLoader.js';
import {
  RATE_LIMIT_KEYS,
  type RateLimitKey,
} from './database/entities/RateLimitSetting.js';
import { AuditService } from './modules/audit/application/AuditService.js';
import { getRedis } from './core/cache/redisClient.js';

async function bootstrap(): Promise<void> {
  // env.ts tu parse process.env va fail-fast neu secret sai.
  logger.info(
    { env: env.NODE_ENV, port: env.PORT, prefix: env.API_PREFIX, db: `${env.DB_HOST}/${env.DB_NAME}` },
    'Starting MIND API',
  );

  /**
   * Client TypeORM (legacy) — có cờ bật/tắt để cô lập lỗi.
   *
   * `DB_LEGACY_TYPEORM_ENABLED=false` → bỏ qua `initialize()`. Lúc đó các
   * module CHƯA migrate (Pha 2–5) sẽ lỗi khi gọi `dataSource.getRepository`.
   * Vì vậy cờ này chỉ dùng để chẩn đoán, KHÔNG dùng trong production —
   * sẽ bị gỡ cùng TypeORM ở Pha 5.
   */
  if (env.DB_LEGACY_TYPEORM_ENABLED) {
    try {
      await AppDataSource.initialize();
      logger.info('Database connected successfully');
    } catch (error) {
      logger.error({ err: error }, 'Database connection failed');
      process.exit(1);
    }
  } else {
    logger.warn(
      'DB_LEGACY_TYPEORM_ENABLED=false — module chưa migrate (Pha 2–5) sẽ không hoạt động',
    );
  }

  /**
   * Client Drizzle (Pha 1+) — chạy SONG SONG với TypeORM trên cùng DB.
   *
   * Fail-soft: nếu Drizzle không khởi tạo được, TypeORM vẫn phục vụ toàn
   * bộ request (tới Pha 5 chưa module nào dùng Drizzle). Log error rõ ràng
   * để operator biết, nhưng KHÔNG exit process — sẵn sàng cho việc gỡ
   * TypeORM dần dần theo từng pha.
   */
  try {
    await getDb();
    logger.info('Drizzle client initialized');
  } catch (error) {
    logger.error({ err: error }, 'Drizzle client failed to initialize (TypeORM path unaffected)');
  }

  const app = createApp(AppDataSource);

  // Tao HTTP server de socket.io co the lang nghe cung port
  const httpServer: HttpServer = createServer(app);

  // ─── Redis (wait until connected before accepting requests) ─────────────────
  try {
    await waitUntilRedisConnected(10_000);
  } catch (err) {
    logger.warn({ err }, 'Redis did not connect in time; starting anyway (best-effort)');
  }

  // ─── Rate-limit runtime config (3-tier cache) ──────────────────────────────
  // Set default DataSource cho `loadFromDb` lazy loader, sau do refresh
  // hot cache tu Redis (fallback DB neu Redis miss). Fail-open neu fail.
  setDefaultDataSource(AppDataSource);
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
  const chatService = new ChatService(AppDataSource);
  const chatIo = createChatSocket({
    httpServer,
    dataSource: AppDataSource,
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
  startRaceTimeoutCron(AppDataSource);

  // ─── Reminder cron (Phase 9) ──────────────────────────────────────────────
  startReminderCron(AppDataSource);

  // ─── Retention cron (Phase 10) ─────────────────────────────────────────────
  startRetentionCron(AppDataSource);
  startDeletionCron(AppDataSource);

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
        // Dong Drizzle pool truoc TypeORM — hai client dung chung DB,
        // dong theo thu tu de tranh connection dang chay bi cut.
        void closeDb()
          .catch((err: unknown) => {
            logger.warn({ err }, 'Drizzle pool close failed');
          })
          .finally(() => {
            // Chỉ destroy khi đã initialize — `DataSource.destroy()` trên
            // instance chưa init sẽ throw.
            const destroyTypeorm = env.DB_LEGACY_TYPEORM_ENABLED && AppDataSource.isInitialized
              ? AppDataSource.destroy()
              : Promise.resolve();
            void destroyTypeorm.finally(() => {
              logger.info('Database connection closed');
              process.exit(0);
            });
          });
      });
    });

    // Khong cho request treo lam server khong tat duoc.
    setTimeout(() => {
      logger.error('Force exit sau 10s');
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
 * Tach module-level vi can tham chieu `AppDataSource` luc startup, va de
 * test integration co the re-use.
 */
async function runRateLimitAutoExpire(): Promise<void> {
  if (!AppDataSource.isInitialized) return;
  const now = new Date();
  const expired = (await AppDataSource.query(
    `SELECT setting_key, disabled_by, disabled_reason
       FROM rate_limit_settings
      WHERE is_disabled = 1
        AND expires_at IS NOT NULL
        AND expires_at <= @0
        AND deleted_at IS NULL`,
    [now.toISOString()],
  )) as Array<{ setting_key: RateLimitKey; disabled_by: string | null; disabled_reason: string | null }>;

  if (expired.length === 0) return;

  const audit = new AuditService(AppDataSource);
  for (const row of expired) {
    const k = row.setting_key;
    await AppDataSource.query(
      `UPDATE rate_limit_settings
          SET is_disabled = 0,
              disabled_reason = NULL,
              disabled_by = NULL,
              expires_at = NULL,
              updated_at = SYSUTCDATETIME()
        WHERE setting_key = @0`,
      [k],
    );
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
      metadata: { reason: 'expires_at reached', previous: row.disabled_reason },
      ipAddress: null,
      userAgent: 'system:auto-expire-worker',
    });
    logger.info({ key: k }, 'rate-limit auto re-enabled (expires_at reached)');
  }
}
