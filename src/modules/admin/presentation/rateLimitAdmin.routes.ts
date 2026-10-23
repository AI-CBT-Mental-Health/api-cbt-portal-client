/**
 * Admin module — runtime toggle cho rate-limit.
 *
 * Endpoint admin tam thoi tat rate-limit (general / auth / clinical).
 * Moi thao tac deu ghi audit log va update 3 tier cache (DB + Redis +
 * hot cache in-memory) de ap dung ngay cho toan bo Node instance.
 *
 * Role: chi `admin` moi duoc phep (admin/supervisor KHONG — supervisor
 * can xem stats, nhung khong duoc override policy bao mat).
 *
 * Luu y bao mat:
 * - Reason bat buoc (>= 5 ky tu, <= 500) → audit trail day du.
 * - exp xỉrpiry optional, nhung neu co thi khong du qua khu (< 1 phut)
 *   tranh user dat lo luon sai.
 * - Kham sat IP + User-Agent de truy vet.
 *
 * ## Pha 2 — đã migrate sang Drizzle
 *
 * - `DataSource` → `Db` (Drizzle client).
 * - Raw SQL SELECT → query builder type-safe.
 * - Raw SQL UPSERT → raw SQL với bind param của Drizzle (giữ nguyên shape
 *   `IF EXISTS ... UPDATE ... ELSE INSERT` như bản TypeORM).
 * - `AuditService` (TypeORM) → `DrizzleAuditService` (Drizzle).
 *
 * ### Vì sao UPSERT vẫn dùng raw SQL
 *
 * Drizzle MSSQL **không có** `onConflictDoUpdate` (đó là API Postgres).
 * Tương đương MSSQL là `MERGE` — nhưng `MERGE` có known bug của Microsoft
 * (KB501263) khiến `OUTPUT` trả sai dòng khi bảng có trigger. Bảng
 * `rate_limit_settings` không có trigger, nhưng để giữ **đúng hành vi** của
 * code cũ (và giữ nguyên câu SQL đã review), ta dùng
 * `IF EXISTS ... UPDATE ... ELSE INSERT` — cùng shape với bản TypeORM, chỉ
 * đổi cách bind param.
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

/** Zod schema cho PATCH body. */
const toggleSchema = z.object({
  key: z.enum(RATE_LIMIT_KEYS),
  enabled: z.boolean(),
  reason: z.string().min(5).max(500),
  /** ISO datetime — neu dat phai it nhat 60 giay trong tuong lai. */
  expiresAt: z
    .string()
    .datetime()
    .optional()
    .refine(
      (v) => !v || new Date(v).getTime() > Date.now() + 60_000,
      { message: 'expiresAt phai cach hien tai it nhat 60 giay' },
    ),
});

type ToggleInput = z.infer<typeof toggleSchema>;

/**
 * Row from DB — type-safe contract.
 *
 * `setting_key` là `nvarchar(50)` không có CHECK constraint → đọc ra kiểu
 * `string`. Ta ép về `RateLimitKey` bằng `isRateLimitKey()`; row có key lạ
 * (nhập tay / script cũ) bị **loại khỏi map** thay vì lặng lẽ xử lý sai.
 */
interface RateLimitRow {
  settingKey: RateLimitKey;
  isDisabled: boolean;
  disabledReason: string | null;
  disabledBy: string | null;
  expiresAt: string | null;
  updatedAt: string | null;
}

/** Redis raw JSON shape (per-key `ratelimit:config:<key>`). */
const REDIS_KEY_PREFIX = 'ratelimit:config:';
const REDIS_TTL_SECONDS = 600;

export function createRateLimitAdminRouter(db: Db): Router {
  const router = Router();
  const auditService = new DrizzleAuditService(db);

  /**
   * GET /api/v1/admin/rate-limit/config
   * Tra ve state hien tai cua ca 3 limiter (DB read-through).
   */
  router.get(
    '/config',
    requireAuth,
    roleGuard('admin'),
    asyncHandler(async (_req, res) => {
      const rows = await db
        .select({
          settingKey: rateLimitSettings.settingKey,
          isDisabled: rateLimitSettings.isDisabled,
          disabledReason: rateLimitSettings.disabledReason,
          disabledBy: rateLimitSettings.disabledBy,
          expiresAt: rateLimitSettings.expiresAt,
          updatedAt: rateLimitSettings.updatedAt,
        })
        .from(rateLimitSettings)
        .where(isNull(rateLimitSettings.deletedAt));

      const byKey = new Map(
        rows
          .filter((r): r is typeof r & { settingKey: RateLimitKey } =>
            isRateLimitKey(r.settingKey),
          )
          .map((r) => [r.settingKey, r]),
      );
      const config = {
        general: serializeState(byKey.get('general')),
        auth: serializeState(byKey.get('auth')),
        clinical: serializeState(byKey.get('clinical')),
      };
      res.json(config);
    }),
  );

  /**
   * PATCH /api/v1/admin/rate-limit/toggle
   * Body: { key, enabled, reason, expiresAt? }
   *
   * Side effects (in order):
   * 1. Validate schema.
   * 2. UPSERT row trong DB.
   * 3. SET Redis key `ratelimit:config:<key>` voi TTL 10 phut.
   * 4. Ghi audit log qua `AuditService.record`.
   * 5. Tra ve state moi.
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
        // requireAuth da dam bao, nhung TypeScript can guard.
        throw new Error('req.user missing — requireAuth must run before this handler');
      }

      // 1. UPSERT row DB. expiresAt co the undefined → SQL null.
      //    Dùng raw SQL de upsert (migration da seed 3 row fixed id,
      //    nen can UPDATE neu ton tai, INSERT neu chua).
      const expiresAtSql = body.expiresAt
        ? new Date(body.expiresAt).toISOString()
        : null;
      const updatedAt = new Date().toISOString();
      await db.execute(sql`
        IF EXISTS (
          SELECT 1 FROM rate_limit_settings
           WHERE setting_key = ${body.key} AND deleted_at IS NULL
        )
        BEGIN
          UPDATE rate_limit_settings
             SET is_disabled = ${body.enabled ? 1 : 0},
                 disabled_reason = ${body.reason},
                 disabled_by = ${actor.id},
                 expires_at = ${expiresAtSql},
                 updated_at = ${updatedAt}
           WHERE setting_key = ${body.key} AND deleted_at IS NULL
        END
        ELSE
        BEGIN
          INSERT INTO rate_limit_settings
            (id, setting_key, is_disabled, disabled_reason, disabled_by, expires_at, created_at, updated_at)
          VALUES (
            ${`rls-${body.key}-manual-${Date.now()}`},
            ${body.key},
            ${body.enabled ? 1 : 0},
            ${body.reason},
            ${actor.id},
            ${expiresAtSql},
            ${updatedAt},
            ${updatedAt}
          )
        END
      `);

      // 2. Cap nhat hot cache + Redis.
      const expiresAtMs = body.expiresAt ? new Date(body.expiresAt).getTime() : null;
      // Update hot cache thong qua dynamic import (tranh vong import module).
      const cfg = await import('../../../core/http/rateLimitConfig.js');
      cfg.setRateLimitState(body.key, {
        isDisabled: body.enabled,
        expiresAt: expiresAtMs,
      });

      const r = await getRedis();
      if (r) {
        try {
          await r.set(
            `${REDIS_KEY_PREFIX}${body.key}`,
            JSON.stringify({ isDisabled: body.enabled, expiresAt: expiresAtMs }),
            'EX',
            REDIS_TTL_SECONDS,
          );
        } catch (err) {
          logger.warn(
            { err: (err as Error).message, key: body.key },
            'rate-limit toggle: Redis SETEX failed (hot cache van dang active)',
          );
        }
      }

      // 3. Audit.
      await auditService.record({
        actorId: actor.id,
        action: body.enabled ? 'disable_rate_limit' : 'enable_rate_limit',
        entity: 'rate_limit_settings',
        entityId: body.key,
        metadata: {
          reason: body.reason,
          expiresAt: body.expiresAt ?? null,
        },
        ipAddress: getClientIp(req),
        userAgent: req.headers['user-agent']?.slice(0, 500) ?? null,
      });

      logger.info(
        {
          actor: actor.id,
          key: body.key,
          enabled: body.enabled,
          expiresAt: expiresAtMs,
        },
        'rate-limit toggled',
      );

      res.json({
        ok: true,
        state: {
          key: body.key,
          isDisabled: body.enabled,
          disabledBy: actor.id,
          disabledReason: body.reason,
          expiresAt: expiresAtMs,
        },
      });
    }),
  );

  return router;
}

interface SerializedState {
  isDisabled: boolean;
  disabledReason: string | null;
  disabledBy: string | null;
  expiresAt: number | null;
  updatedAt: number | null;
}

function serializeState(row: RateLimitRow | undefined): SerializedState {
  if (!row) {
    return {
      isDisabled: false,
      disabledReason: null,
      disabledBy: null,
      expiresAt: null,
      updatedAt: null,
    };
  }
  return {
    isDisabled: Boolean(row.isDisabled),
    disabledReason: row.disabledReason,
    disabledBy: row.disabledBy,
    // `expires_at`/`updated_at` là chuỗi ISO (`mode: 'string'`) → epoch ms.
    expiresAt: row.expiresAt ? new Date(row.expiresAt).getTime() : null,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).getTime() : null,
  };
}

/** Lay IP tu trusted proxy (Express `trust proxy` da set 1). */
function getClientIp(req: { headers: Record<string, string | string[] | undefined> }): string | null {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0]?.trim() ?? null;
  return null;
}
