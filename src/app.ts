/**
 * Express app — ghep middleware + router.
 *
 * Thu tu QUAN TRONG (Express chay theo thu tu dang ky):
 * 1. `helmet` + `cors` + `compression` — truoc moi thu khac.
 * 2. `express.json` voi gioi han kich thuoc — chan payload qua lon.
 * 3. `pinoHttp` — log request, da redact san trong `logger.ts`.
 * 4. Rate limit chung.
 * 5. Swagger (public).
 * 6. Router v1.
 * 7. `notFoundHandler` roi `errorHandler` — LUON cuoi cung.
 */
import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { pinoHttp, type Options as PinoHttpOptions } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import type { DataSource } from 'typeorm';
import { pinoHttpLogger } from './core/http/logging.js';
import { generalLimiter } from './core/http/rateLimit.js';
import { errorHandler, notFoundHandler } from './core/errors/errorHandler.js';
import { corsOrigins } from './config/env.js';
import { createV1Router } from './routes/index.js';
import { openApiSpec } from './docs/openapi.js';

export function createApp(dataSource: DataSource): Express {
  const app = express();

  // Docs tro truc tiep vao app nen phai truoc het.
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      // Swagger UI can inline script/style.
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        // Cho phep request khong co Origin (curl, server-to-server, mobile).
        if (!origin) {
          callback(null, true);
          return;
        }
        if (corsOrigins.includes(origin) || corsOrigins.includes('*')) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin khong duoc phep: ${origin}`));
      },
      credentials: true,
      exposedHeaders: ['RateLimit', 'RateLimit-Policy'],
    }),
  );

  app.use(compression());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.use(
    pinoHttp({
      logger: pinoHttpLogger,
      // KHONG log body request — chua mat khau + noi dung lam sang.
      customLogLevel: (_req: unknown, res: { statusCode: number }, error?: unknown) => {
        if (error || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
    } as PinoHttpOptions),
  );

  app.use(generalLimiter);

  // ─── Swagger UI ───────────────────────────────────────────────────
  app.get('/api/docs.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.use(
    '/api/docs',
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, {
      customSiteTitle: 'CBT Portal API',
      swaggerOptions: { persistAuthorization: true, displayRequestDuration: true },
    }),
  );

  // ─── API v1 ───────────────────────────────────────────────────────
  app.use(process.env.API_PREFIX ?? '/api/v1', createV1Router(dataSource));

  // ─── Terminal handlers ────────────────────────────────────────────
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp;
