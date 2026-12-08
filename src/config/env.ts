import { z } from 'zod';
import { resolveCorsOrigins } from './cors.js';

/**
 * Schema kiểm tra biến môi trường. Fail-fast lúc startup: nếu thiếu secret
 * hoặc secret quá yếu thì process không được phép chạy.
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    API_PREFIX: z.string().startsWith('/').default('/api/v1'),
    CORS_ORIGINS: z.string().default('http://localhost:5173'),

    DB_HOST: z.string().min(1).default('localhost'),
    DB_PORT: z.coerce.number().int().positive().default(1433),
    DB_USER: z.string().min(1).default('sa'),
    DB_PASSWORD: z.string().min(1, 'DB_PASSWORD is required'),
    DB_NAME: z.string().min(1).default('cbt_portal'),
    DB_LOGGING: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

    // ─── Cookie phiên ────────────────────────────────────────────────
    // Access/refresh token nằm trong httpOnly cookie nên JS không đọc được:
    // XSS không lấy được token. Đổ lại là phải bảo vệ CSRF.
    /** Khoá HMAC cho CSRF token (signed double-submit cookie). */
    CSRF_SECRET: z.string().min(32, 'CSRF_SECRET must be at least 32 characters'),
    /** `true` khi chạy HTTPS. Local dev HTTP phải để `false`. */
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /** sameSite của cookie. `none` chỉ hợp lệ khi `COOKIE_SECURE=true`. */
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
    /** Chỉ cần khi FE và BE khác subdomain. Bỏ trống = cookie host-only. */
    COOKIE_DOMAIN: z.string().optional(),

    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),

    MAX_LOGIN_ATTEMPTS: z.coerce.number().int().positive().default(5),
    LOCK_DURATION_MINUTES: z.coerce.number().int().positive().default(15),
    RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(15),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    CLINICAL_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),

    SEED_DEMO_PASSWORD: z.string().min(6).default('123456'),

    // ─── AI / Vilao LLM ───────────────────────────────────────────────
    /**
     * Consumer key for inference only (sk-...).
     * Management requests use VILAO_MANAGEMENT_TOKEN (pat-...).
     */
    VILAO_API_KEY: z
      .string()
      .regex(/^(?:sk-\S+|placeholder\S*)$/, 'VILAO_API_KEY must be a ViLao consumer key (sk-...)'),
    /** Personal Access Token chỉ dành cho API quản trị v2, không dùng gọi chat. */
    VILAO_MANAGEMENT_TOKEN: z
      .string()
      .regex(/^(?:pat-\S+|placeholder\S*)$/, 'VILAO_MANAGEMENT_TOKEN must be a ViLao PAT (pat-...)')
      .default('placeholder-management-token'),
    /** OpenAI-compatible base URL. Có thể trỏ tới gateway riêng. */
    VILAO_API_URL: z.string().url().default('https://api.vilao.ai/v1'),
    /** Base URL API quản trị v2 của ViLao. */
    VILAO_MANAGEMENT_URL: z.string().url().default('https://vilao.ai/api/v2'),
    /** Model mặc định — `kimi-k3` là lựa chọn tiết kiệm theo plan. */
    VILAO_MODEL: z.string().min(1).default('kimi-k3'),
    /** Tổng quota VND/tháng để guard chi phí. 0 = unlimited. */
    AI_MONTHLY_BUDGET_VND: z.coerce.number().int().nonnegative().default(5_000_000),
    OUTBOX_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    AI_ASSISTANT_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    AI_ASSISTANT_DISABLED_CAPABILITIES: z.string().default(''),
    AI_ASSISTANT_DISABLED_ROLES: z.string().default(''),

    // ─── E2E chat (Phase 8) ──────────────────────────────────────────
    /**
     * Chế độ mã hoá chat:
     * - `off`           — Phase 7 fallback (plaintext).
     * - `opportunistic` — counselor có CounselorKey thì mã hoá; không thì plaintext.
     * - `forced`        — bắt buộc mã hoá (reject nếu counselor chưa setup).
     */
    CHAT_ENCRYPTION_MODE: z.enum(['off', 'opportunistic', 'forced']).default('opportunistic'),
    /**
     * Secret >= 32 bytes cho BE-side HMAC ký challenge + audit.
     * KHÔNG dùng để derive/unwrap user key (chỉ counselor giữ private key).
     */
    KEY_SERVER_SECRET: z.string().min(32, 'KEY_SERVER_SECRET phải >= 32 ký tự'),

    /**
     * Secret cho HMAC sinh `clientAlias` (alias 4 ký tự hiển thị cho client
     * trong chat thread). Sinh deterministic: cùng seed → cùng alias.
     *
     * PHẢI >= 32 ký tự. Đổi giá trị này sẽ sinh alias khác cho các thread
     * mới — alias cũ đã lưu trong DB không bị ảnh hưởng (chỉ dùng để hiển
     * thị, không phải lookup key).
     */
    ALIAS_SECRET: z.string().min(32, 'ALIAS_SECRET phải >= 32 ký tự'),

    // ─── Notifications (Phase 9) ──────────────────────────────────────
    /**
     * SMTP cho email channel. Mac dinh Gmail SMTP (smtp.gmail.com:587).
     * Production: doi sang Mailgun, SES, hay server rieng.
     *
     * SMTP_PASS phai la App Password (khong phai password thuong, ke ca 2FA off).
     */
    SMTP_HOST: z.string().min(1).default('smtp.gmail.com'),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: z.string().min(1).default('placeholder@gmail.com'),
    SMTP_PASS: z.string().min(1).default('placeholder-app-password'),
    SMTP_FROM: z.string().min(1).default('placeholder@gmail.com'),
    /** Ten hien thi trong email (vd "MIND"). */
    SMTP_FROM_NAME: z.string().min(1).default('MIND'),
    /**
     * VAPID keys cho Web Push (Phase 9.2). Generate 1 lan:
     *   npx web-push generate-vapid-keys
     * Paste output vao day. Public key se duoc FE include trong subscribe().
     */
    VAPID_PUBLIC_KEY: z.string().min(20).default('placeholder-vapid-public-key-replace-me'),
    VAPID_PRIVATE_KEY: z.string().min(20).default('placeholder-vapid-private-key-replace-me'),
    VAPID_SUBJECT: z.string().min(1).default('mailto:admin@cbt.vn'),

    // ─── Cloudinary (media storage) ─────────────────────────────────
    /**
     * Cloudinary cloud name, API key + secret. Lấy từ dashboard Cloudinary.
     * Production BẮT BUỘC dùng giá trị thật; dev có thể dùng placeholder để
     * code chạy được (khi đó endpoint upload sẽ trả lỗi 503 nếu gọi thật).
     */
    CLOUDINARY_CLOUD_NAME: z.string().min(1).default('placeholder-cloud'),
    CLOUDINARY_API_KEY: z.string().min(1).default('placeholder-key'),
    CLOUDINARY_API_SECRET: z.string().min(1).default('placeholder-secret'),
    /** Folder gốc trên Cloudinary. Mọi upload sẽ nằm trong folder này. */
    CLOUDINARY_UPLOAD_FOLDER: z.string().default('mind-portal'),

    // ─── Redis (cache layer) ──────────────────────────────────────────
    /**
     * Redis connection URL. Trong Docker: `redis://redis:6379`.
     * Ngoài Docker (WSL/host): `redis://localhost:6380` (port 6380 để tránh
     * xung đột với service có sẵn trên 6379).
     */
    REDIS_URL: z
      .string()
      .url()
      .refine((u) => !u.includes('localhost') || u.includes('@'), {
        message: 'REDIS_URL pointed to localhost but has no password — set redis://:<pw>@host:port',
      }),
    /** Flag tắt cache khi debug — `false` = tất cả cacheGet/Set thành no-op. */
    REDIS_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    REDIS_COORDINATION_URL: z.union([z.string().url(), z.literal('')]).default(''),
    REDIS_COORDINATION_PORT: z.coerce.number().int().min(1).max(65535).default(6381),
    /** TTL mặc định (giây) cho cache key. */
    REDIS_DEFAULT_TTL_SECONDS: z.coerce.number().int().positive().default(300),
    /**
     * Ngân sách VND/tháng — khi vượt sẽ log warning.
     * 0 = unlimited (cho dev/test). Production đặt 500_000 (500K VND).
     */
    REDIS_MONTHLY_BUDGET_VND: z.coerce.number().int().nonnegative().default(500_000),
    /**
     * Số Redis instances đang chạy (cho cost-per-instance metric).
     * Standalone MVP = 1. Khi lên Sentinel/Cluster cập nhật lên 3/6.
     */
    REDIS_INSTANCE_COUNT: z.coerce.number().int().positive().default(1),
  })
  .superRefine((env, ctx) => {
    // Cookie `SameSite=None` mà không `Secure` sẽ bị browser chặn ngay, và
    // triệu chứng là "đăng nhập xong nhưng request sau luôn 401" — rất khó
    // chẩn đoán. Bắt lỗi ngay lúc khởi động thay vì để dev tự mò.
    if (env.COOKIE_SAME_SITE === 'none' && !env.COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SAME_SITE'],
        message:
          'COOKIE_SAME_SITE=none requires COOKIE_SECURE=true (browsers reject non-secure cookies)',
      });
    }

    for (const key of ['VILAO_API_URL', 'VILAO_MANAGEMENT_URL'] as const) {
      if (!URL.canParse(env[key])) continue;
      const url = new URL(env[key]);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
        || (env.NODE_ENV === 'production' && url.protocol !== 'https:')) {
        ctx.addIssue({ code: 'custom', path: [key], message: `${key} must be an HTTP(S) base URL without credentials, query or fragment; production requires HTTPS` });
      }
    }

    if (env.NODE_ENV !== 'production') return;

    for (const key of ['VILAO_API_KEY', 'VILAO_MANAGEMENT_TOKEN'] as const) {
      if (env[key].startsWith('placeholder')) {
        ctx.addIssue({ code: 'custom', path: [key], message: `${key} is still a placeholder in production` });
      }
    }

    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET in production',
      });
    }

    if (!env.COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SECURE'],
        message:
          'COOKIE_SECURE must be true in production (session cookies must not be sent over HTTP)',
      });
    }

    for (const secret of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'CSRF_SECRET'] as const) {
      if (env[secret].includes('thay_bang') || env[secret].toLowerCase().includes('change')) {
        ctx.addIssue({
          code: 'custom',
          path: [secret],
          message: `${secret} is still a placeholder; replace it with a real secret value`,
        });
      }
    }

    if (
      env.KEY_SERVER_SECRET.includes('thay_bang') ||
      env.KEY_SERVER_SECRET.toLowerCase().includes('change')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['KEY_SERVER_SECRET'],
        message:
          'KEY_SERVER_SECRET is still a placeholder; replace it with a real secret value in production',
      });
    }

    if (
      env.ALIAS_SECRET.includes('thay_bang') ||
      env.ALIAS_SECRET.toLowerCase().includes('change')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALIAS_SECRET'],
        message:
          'ALIAS_SECRET is still a placeholder; replace it with a real secret value in production',
      });
    }

    if (env.NODE_ENV === 'production') {
      for (const secret of ['SMTP_PASS', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'] as const) {
        if (env[secret].includes('placeholder') || env[secret].includes('thay_bang')) {
          ctx.addIssue({
            code: 'custom',
            path: [secret],
            message: `${secret} is still a placeholder in production`,
          });
        }
      }
    }

    // Redis production: warn neu REDIS_URL tro ve localhost (co the la
    // nguyen nhan: chua doi compose env, hoac Redis dang chay o host ngoai
    // docker network). Van cho phep vi co the dung sidecar pattern.
    if (
      env.NODE_ENV === 'production' &&
      env.REDIS_ENABLED &&
      (env.REDIS_URL.includes('localhost') || env.REDIS_URL.includes('127.0.0.1'))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['REDIS_URL'],
        message:
          'REDIS_URL points to localhost in production — make sure the Redis container runs in the same docker network (redis://redis:6379) or a sidecar is mounted',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  // dotenv phải nạp trước khi đọc process.env.
  // Dùng lazy require để tránh phụ thuộc thứ tự import ở các module khác.
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  return result.data;
}

export const env: Env = loadEnv();

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
export const isDevelopment = env.NODE_ENV === 'development';

/**
 * Danh sách origin được phép gọi API (dùng cho CORS HTTP và WebSocket).
 *
 * Dùng `resolveCorsOrigins` thay vì tách chuỗi thô:
 * - Non-production: tự động bảo đảm có `http://localhost:5173` và
 *   `http://127.0.0.1:5173` (hai origin khác nhau theo RFC 6454) dù
 *   `CORS_ORIGINS` có cấu hình thiếu hay không.
 * - Production: chỉ dùng đúng `CORS_ORIGINS` — KHÔNG tự thêm origin dev.
 */
export const corsOrigins: string[] = resolveCorsOrigins(env.CORS_ORIGINS, { isProduction });
