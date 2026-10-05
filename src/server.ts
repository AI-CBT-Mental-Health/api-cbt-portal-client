/**
 * Server bootstrap.
 *
 * Trach nhiem:
 * 1. Nap `.env` (dotenv) TRUOC moi import config.
 * 2. Khoi tao DataSource (synchronize: false — chi migration moi tao bang).
 * 3. Tao Express app + listen.
 * 4. Graceful shutdown: dong HTTP truoc, dong DB sau.
 */
import 'dotenv/config';
import { createApp } from './app.js';
import { AppDataSource } from './database/data-source.js';
import { logger } from './core/logger/logger.js';
import { env, isProduction } from './config/env.js';

async function bootstrap(): Promise<void> {
  // env.ts tu parse process.env va fail-fast neu secret sai.
  logger.info(
    { env: env.NODE_ENV, port: env.PORT, prefix: env.API_PREFIX, db: `${env.DB_HOST}/${env.DB_NAME}` },
    'Khoi dong CBT Portal API',
  );

  try {
    await AppDataSource.initialize();
    logger.info('Ket noi co so du lieu thanh cong');
  } catch (error) {
    logger.error({ err: error }, 'Khong ket noi duoc co so du lieu');
    process.exit(1);
  }

  const app = createApp(AppDataSource);
  const server = app.listen(env.PORT, () => {
    logger.info(`API san sang tai http://localhost:${env.PORT}${env.API_PREFIX}`);
    logger.info(`Swagger tai http://localhost:${env.PORT}/api/docs`);
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'Dang tat server...');
    server.close(() => {
      void AppDataSource.destroy().finally(() => {
        logger.info('Da dong ket noi database');
        process.exit(0);
      });
    });

    // Khong cho request treo treo lam server khong tat duoc.
    setTimeout(() => {
      logger.error('Force exit sau 10s');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Unhandled promise rejection');
    if (isProduction) process.exit(1);
  });
}

void bootstrap();
