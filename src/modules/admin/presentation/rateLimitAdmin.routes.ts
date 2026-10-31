/**
 * Admin module — runtime toggle cho rate-limit.
 *
 * Rate-limit mặc định TẮT cho mọi key (general / auth / clinical / chat).
 * Admin bật một limiter qua endpoint này; có thể đặt `expiresAt` để tự tắt.
 * Mỗi thao tác đều ghi audit log và update 3 tier cache (DB + Redis +
 * hot cache in-memory) để áp dụng ngay cho toàn bộ Node instance.
 *
 * Role: chỉ `admin`.
 *
 * Lưu ý bảo mật:
 * - Reason bắt buộc (>= 5 ký tự, <= 500) → audit trail đầy đủ.
 * - expiresAt optional, chỉ có nghĩa khi bật; phải cách hiện tại >= 60s.
 * - Ghi IP + User-Agent để truy vết.
 *
 * ### Vì sao UPSERT dùng raw SQL
 *
 * Drizzle MSSQL **không có** `onConflictDoUpdate` (API Postgres). `MERGE`
 * có known bug (KB501263) khi bảng có trigger, nên dùng
 * `IF EXISTS ... UPDATE ... ELSE INSERT` với bind param của Drizzle.
 */
import { Router } from 'express';
import { z } from 'zod';
import { isNull, sql } from 'drizzle-orm';

import { type Db } from '../../../database/db.js';
import { rateLimitSettings } from '../../../database/drizzle/schema.js';
import {
  RATE_LIMIT_KEYS,
  isRateLimitKey,
  type RateLimitKey,
} from '../../../database/rateLimitKeys.js';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import { getRedis } from '../../../core/cache/redisClient.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import { logger } from '../../../core/logger/logger.js';
import {
  RATE_LIMIT_REDIS_KEY_PREFIX,
  setRateLimitState,
} from '../../../core/http/rateLimitConfig.js';

const MIN_EXPIRY_LEAD_MS = 60_000;
const REDIS_TTL_SECONDS = 600;

/** Zod schema cho PATCH body. `enabled=true` nghĩa là BẬT limiter. */
export const toggleSchema = z
  .object({
    key: z.enum(RATE_LIMIT_KEYS),
    enabled: z.boolean(),
    reason: z.string().trim().min(5).max(500),
    /** ISO datetime — tự tắt lúc này. Phải ít nhất 60 giây trong tương lai. */
    expiresAt: z
      .string()
      .datetime()
      .optional()
      .refine((v) => !v || new Date(v).getTime() > Date.now() + MIN_EXPIRY_LEAD_MS, {
        message: 'expiresAt phải cách hiện tại ít nhất 60 giây',
      }),
  })
  .refine((v) => v.enabled || !v.expiresAt, {
    message: 'expiresAt chỉ dùng khi bật rate-limit',
    path: ['expiresAt'],
  });

type ToggleInput = z.infer<typeof toggleSchema>;

/**
 * Row from DB — `setting_key` là `nvarchar(50)` không có CHECK constraint.
 * Row có key lạ bị loại khỏi map qua `isRateLimitKey()`.
 */
interface RateLimitRow {
  settingKey: RateLimitKey;
  isEnabled: boolean;
  reason: string | null;
  changedBy: string | null;
  expiresAt: string | null;
  updatedAt: string | null;
}

export interface SerializedState {
  isEnabled: boolean;
  reason: string | null;
  changedBy: string | null;
  expiresAt: number | null;
  updatedAt: number | null;
}

export function createRateLimitAdminRouter(db: Db): Router {
  const router = Router();
  const auditService = new DrizzleAuditService(db);

  /**
   * GET /api/v1/admin/rate-limit/config
   * Trả về state hiện tại của tất cả limiter (DB read-through).
   */
  router.get(
    '/config',
    requireAuth,
    roleGuard('admin'),
    asyncHandler(async (_req, res) => {
      const rows = await db
        .select({
          settingKey: rateLimitSettings.settingKey,
          isEnabled: rateLimitSettings.isEnabled,
          reason: rateLimitSettings.reason,
          changedBy: rateLimitSettings.changedBy,
          expiresAt: rateLimitSettings.expiresAt,
          updatedAt: rateLimitSettings.updatedAt,
        })
        .from(rateLimitSettings)
        .where(isNull(rateLimitSettings.deletedAt));

      const byKey = new Map(
        rows
          .filter((r): r is typeof r & { settingKey: RateLimitKey } => isRateLimitKey(r.settingKey))
          .map((r) => [r.settingKey, r]),
      );
      res.json(buildConfigResponse(byKey));
    }),
  );

  /**
   * PATCH /api/v1/admin/rate-limit/toggle
   * Body: { key, enabled, reason, expiresAt? }
   *
   * 1. UPSERT row DB.  2. Hot cache + Redis.  3. Audit log.  4. Trả state mới.
   */
  router.patch(
    '/toggle',
    requireAuth,
    roleGuard('admin'),
    validate({ body: toggleSchema }),
    asyncHandler(async (req, res) => {
      const body = req.body as ToggleInput;
      const actor = req.user;
      if (!actor) {
        throw new Error('req.user missing — requireAuth must run before this handler');
      }

      const expiresAtMs = body.expiresAt ? new Date(body.expiresAt).getTime() : null;
      const expiresAtSql = expiresAtMs !== null ? new Date(expiresAtMs).toISOString() : null;
      const updatedAt = new Date().toISOString();
      const enabledBit = body.enabled ? 1 : 0;

      await db.execute(sql`
        IF EXISTS (
          SELECT 1 FROM rate_limit_settings
           WHERE setting_key = ${body.key} AND deleted_at IS NULL
        )
        BEGIN
          UPDATE rate_limit_settings
             SET is_enabled = ${enabledBit},
                 reason = ${body.reason},
                 changed_by = ${actor.id},
                 expires_at = ${expiresAtSql},
                 updated_at = ${updatedAt}
           WHERE setting_key = ${body.key} AND deleted_at IS NULL
        END
        ELSE
        BEGIN
          INSERT INTO rate_limit_settings
            (id, setting_key, is_enabled, reason, changed_by, expires_at, created_at, updated_at)
          VALUES (
            ${`rls-${body.key}-${Date.now()}`},
            ${body.key},
            ${enabledBit},
            ${body.reason},
            ${actor.id},
            ${expiresAtSql},
            ${updatedAt},
            ${updatedAt}
          )
        END
      `);

      const nextState = { isEnabled: body.enabled, expiresAt: expiresAtMs };
      setRateLimitState(body.key, nextState);

      const r = await getRedis();
      if (r) {
        try {
          await r.set(
            `${RATE_LIMIT_REDIS_KEY_PREFIX}${body.key}`,
            JSON.stringify(nextState),
            'EX',
            REDIS_TTL_SECONDS,
          );
        } catch (err) {
          logger.warn(
            { err: (err as Error).message, key: body.key },
            'rate-limit toggle: Redis SET failed (hot cache vẫn đang active)',
          );
        }
      }

      await auditService.record({
        actorId: actor.id,
        action: body.enabled ? 'enable_rate_limit' : 'disable_rate_limit',
        entity: 'rate_limit_settings',
        entityId: body.key,
        metadata: { reason: body.reason, expiresAt: body.expiresAt ?? null },
        ipAddress: getClientIp(req),
        userAgent: req.headers['user-agent']?.slice(0, 500) ?? null,
      });

      logger.info(
        { actor: actor.id, key: body.key, enabled: body.enabled, expiresAt: expiresAtMs },
        'rate-limit toggled',
      );

      res.json({
        ok: true,
        state: {
          key: body.key,
          isEnabled: body.enabled,
          changedBy: actor.id,
          reason: body.reason,
          expiresAt: expiresAtMs,
        },
      });
    }),
  );

  return router;
}

/** Map đủ mọi key; key chưa có row → mặc định TẮT. */
export function buildConfigResponse(
  byKey: ReadonlyMap<RateLimitKey, RateLimitRow>,
): Record<RateLimitKey, SerializedState> {
  return Object.fromEntries(
    RATE_LIMIT_KEYS.map((k) => [k, serializeState(byKey.get(k))]),
  ) as Record<RateLimitKey, SerializedState>;
}

function serializeState(row: RateLimitRow | undefined): SerializedState {
  if (!row) {
    return { isEnabled: false, reason: null, changedBy: null, expiresAt: null, updatedAt: null };
  }
  const expiresAt = row.expiresAt ? new Date(row.expiresAt).getTime() : null;
  // Hết hạn nhưng worker chưa kịp chạy → hiển thị đúng trạng thái thực tế (TẮT).
  const expired = expiresAt !== null && expiresAt <= Date.now();
  return {
    isEnabled: Boolean(row.isEnabled) && !expired,
    reason: row.reason,
    changedBy: row.changedBy,
    expiresAt: expired ? null : expiresAt,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).getTime() : null,
  };
}

/** Lấy IP từ trusted proxy (Express `trust proxy` đã set 1). */
function getClientIp(req: {
  headers: Record<string, string | string[] | undefined>;
}): string | null {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0]?.trim() ?? null;
  return null;
}
