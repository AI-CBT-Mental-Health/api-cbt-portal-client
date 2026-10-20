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

async function bootstrap(): Promise<void> {
  // env.ts tu parse process.env va fail-fast neu secret sai.
  logger.info(
    { env: env.NODE_ENV, port: env.PORT, prefix: env.API_PREFIX, db: `${env.DB_HOST}/${env.DB_NAME}` },
    'Starting MIND API',
  );

  try {
    await AppDataSource.initialize();
    logger.info('Database connected successfully');
  } catch (error) {
    logger.error({ err: error }, 'Database connection failed');
    process.exit(1);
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

    // Dung cron truoc
    stopDeletionCron();
    stopRetentionCron();
    stopReminderCron();
    stopRaceTimeoutCron();
    stopPeriodicLog();

    // Dong socket.io (co the dang publish)
    void chatIo.close();

    // Dong Redis SAU socket.io (tranh race), TRUOC HTTP server (request
    // dang xu ly co the goi cacheGet cuoi cung).
    void closeRedis().finally(() => {
      // Dong HTTP server
      void httpServer.close(() => {
        void AppDataSource.destroy().finally(() => {
          logger.info('Database connection closed');
          process.exit(0);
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
