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
 */
import { Router } from 'express';
import type { DataSource } from 'typeorm';
import { z } from 'zod';
import { asyncHandler, validate } from '../../../core/http/validate.js';
import { requireAuth, roleGuard } from '../../auth/presentation/middleware.js';
import {
  RATE_LIMIT_KEYS,
  RateLimitSetting,
  type RateLimitKey,
} from '../../../database/entities/RateLimitSetting.js';
import { getRedis } from '../../../core/cache/redisClient.js';
import { AuditService } from '../../audit/application/AuditService.js';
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

/** Row from DB — type-safe contract. */
interface RateLimitRow {
  setting_key: RateLimitKey;
  is_disabled: number | boolean;
  disabled_reason: string | null;
  disabled_by: string | null;
  expires_at: Date | null;
  updated_at: Date | null;
}

/** Redis raw JSON shape (per-key `ratelimit:config:<key>`). */
const REDIS_KEY_PREFIX = 'ratelimit:config:';
const REDIS_TTL_SECONDS = 600;

export function createRateLimitAdminRouter(dataSource: DataSource): Router {
  const router = Router();
  const auditService = new AuditService(dataSource);
  const repo = dataSource.getRepository(RateLimitSetting);

  /**
   * GET /api/v1/admin/rate-limit/config
   * Tra ve state hien tai cua ca 3 limiter (DB read-through).
   */
  router.get(
    '/config',
    requireAuth,
    roleGuard('admin'),
    asyncHandler(async (_req, res) => {
      const rows = (await dataSource.query(
        'SELECT setting_key, is_disabled, disabled_reason, disabled_by, expires_at, updated_at ' +
          'FROM rate_limit_settings WHERE deleted_at IS NULL',
      )) as RateLimitRow[];

      const byKey = new Map(rows.map((r) => [r.setting_key, r]));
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
        throw new Error('req.user mat — requireAuth khong chay truoc');
      }

      // 1. UPSERT row DB. expiresAt co the undefined → SQL null.
      //    Dung raw query de upsert (TypeORM `save` se tao row moi neu
      //    id khac — nhung migration da seed 3 row fixed id, nen can UPSERT).
      const expiresAtSql = body.expiresAt
        ? new Date(body.expiresAt).toISOString()
        : null;
      await dataSource.query(
        `IF EXISTS (SELECT 1 FROM rate_limit_settings WHERE setting_key = @0 AND deleted_at IS NULL)
         BEGIN
           UPDATE rate_limit_settings
              SET is_disabled = @1,
                  disabled_reason = @2,
                  disabled_by = @3,
                  expires_at = @4,
                  updated_at = SYSUTCDATETIME()
            WHERE setting_key = @0 AND deleted_at IS NULL
         END
         ELSE
         BEGIN
           INSERT INTO rate_limit_settings
             (id, setting_key, is_disabled, disabled_reason, disabled_by, expires_at)
           VALUES (@5, @0, @1, @2, @3, @4)
         END`,
        [
          body.key,
          body.enabled ? 1 : 0,
          body.reason,
          actor.id,
          expiresAtSql,
          `rls-${body.key}-manual-${Date.now()}`,
        ],
      );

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

  // Suppress unused-locals warning — `repo` giu cho future admin methods
  // (vd reset all) co the dung TypeORM repository.
  void repo;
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
    isDisabled: Boolean(row.is_disabled),
    disabledReason: row.disabled_reason,
    disabledBy: row.disabled_by,
    expiresAt: row.expires_at ? row.expires_at.getTime() : null,
    updatedAt: row.updated_at ? row.updated_at.getTime() : null,
  };
}

/** Lay IP tu trusted proxy (Express `trust proxy` da set 1). */
function getClientIp(req: { headers: Record<string, string | string[] | undefined> }): string | null {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0]?.trim() ?? null;
  return null;
}
