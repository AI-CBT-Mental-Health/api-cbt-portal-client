/**
 * Express app — ghep middleware + router.
 *
 * Thu tu QUAN TRONG (Express chay theo thu tu dang ky):
 * 1. `helmet` + `cors` + `compression` — truoc moi thu khac.
 * 2. `cookieParser` — phai truoc moi middleware doc `req.cookies`.
 * 3. `express.json` voi gioi han kich thuoc — chan payload qua lon.
 * 4. `pinoHttp` — log request, da redact san trong `logger.ts`.
 * 5. Rate limit chung.
 * 6. Swagger (public).
 * 7. Router v1 (trong do co CSRF guard + Fetch Metadata check).
 * 8. `notFoundHandler` roi `errorHandler` — LUON cuoi cung.
 *
 * ## Pha 5 — chỉ còn Drizzle
 *
 * `createApp()` trước đây nhận **cả hai** client: `dataSource` (TypeORM,
 * phục vụ module chưa migrate) và `db` (Drizzle, phục vụ module đã migrate).
 * Nay toàn bộ module đã dùng Drizzle → chỉ còn tham số `db`.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { pinoHttp, type Options as PinoHttpOptions } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { type Db } from './database/db.js';
import { pinoHttpLogger } from './core/http/logging.js';
import { generalLimiter } from './core/http/rateLimit.js';
import { errorHandler, notFoundHandler } from './core/errors/errorHandler.js';
import { AppError, ERROR_CODES } from './core/errors/AppError.js';
import { corsOrigins } from './config/env.js';
import { isOriginAllowed } from './config/cors.js';
import { createV1Router } from './routes/index.js';
import { openApiSpec } from './docs/openapi.js';

/** Thư mục media tĩnh (storage/media tại gốc package BE). */
const MEDIA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../storage/media');

/** Method chi doc — khong doi state nen kiem tra CSRF/Fetch Metadata khong can. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createApp(db: Db): Express {
  const app = express();

  // Docs tro truc tiep vao app nen phai truoc het.
  app.disable('x-powered-by');
  app.disable('etag'); // tat ETag cho API JSON — tranh axios throw error 304
  // khi browser gui If-None-Match (FE cache response body
  // rat re cho notification prefs nho).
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
        // `isOriginAllowed` xu ly ca wildcard `*` va so sanh chinh xac —
        // cung logic voi WebSocket (chatSocket.ts).
        if (isOriginAllowed(corsOrigins, origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin is not allowed: ${origin}`));
      },
      credentials: true,
      exposedHeaders: ['RateLimit', 'RateLimit-Policy'],
    }),
  );

  app.use(compression());
  // Phai dang ky TRUOC bat ky middleware nao doc `req.cookies` (CSRF, auth).
  app.use(cookieParser());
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

  /**
   * Fetch Metadata check — lop chan CSRF rẻ tiền, bảo vệ mọi route một lần.
   *
   * Trình duyệt luôn gửi `Sec-Fetch-Site`. Request đi kèm cookie chỉ hợp lệ khi
   * `same-origin` (hoặc `same-site`). `cross-site` nghĩa là trang khác đang
   * tự gọi API bằng cookie của nạn nhân → chặn.
   *
   * Đây KHÔNG thay thế CSRF token: request từ subdomain độc hại cùng site
   * vẫn đi qua được (Sec-Fetch-Site = same-site). Nó chỉ cắt lớp tấn công
   * phổ biến nhất, và thêm cho mọi route kể cả route quên gắn guard.
   */
  app.use((req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    const site = req.headers['sec-fetch-site'];
    // Không có header: curl / server-to-server / test — cho qua, CSRF token
    // vẫn là lop bao ve that su.
    // `same-origin` / `same-site` / `none` luôn pass.
    if (site === undefined || site === 'same-origin' || site === 'same-site' || site === 'none') {
      next();
      return;
    }
    // `cross-site`: chi cho qua khi `Origin` nam trong whitelist CORS.
    // Day la truong hop binh thuong khi SPA dev tren mot cong (vd 5173)
    // goi API tren cong khac (vd 3000) — browser xem la cross-site vi
    // port nam trong origin. Neu Origin khong match whitelist, chan.
    if (site === 'cross-site') {
      const origin = req.headers['origin'];
      if (origin !== undefined && corsOrigins.includes(origin)) {
        next();
        return;
      }
    }
    next(new AppError(ERROR_CODES.FORBIDDEN, 'Cross-origin request bi chan'));
  });

  // ─── Swagger UI ───────────────────────────────────────────────────
  app.get('/api/docs.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.use(
    '/api/docs',
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, {
      customSiteTitle: 'MIND API',
      swaggerOptions: { persistAuthorization: true, displayRequestDuration: true },
    }),
  );

  // ─── Static media (seed assets: ảnh, video, tài liệu) ─────────────
  app.use(
    `${process.env.API_PREFIX ?? '/api/v1'}/media`,
    (_req, res, next) => {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      next();
    },
    express.static(MEDIA_DIR, { fallthrough: true, index: false, maxAge: '1h' }),
  );

  // ─── API v1 ───────────────────────────────────────────────────────
  app.use(process.env.API_PREFIX ?? '/api/v1', createV1Router(db));

  // ─── Terminal handlers ────────────────────────────────────────────
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp;
