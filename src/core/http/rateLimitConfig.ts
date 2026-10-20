/**
 * Rate-limit runtime config — hot cache + Redis cache layer + DB fallback.
 *
 * Pattern 3 tier giup middleware `core/http/rateLimit.ts` chi can O(1)
 * check trong `skip()` cua express-rate-limit (khong query DB moi request):
 *
 *   1. Hot cache (Map in-memory, module-level) — duy nhat trong 1 process.
 *      Doc O(1), dung cho skip() per-request.
 *   2. Redis cache (TTL 10 min) — share giữa cac Node instance, refresh
 *      bang `refreshRateLimitConfig` polling 30s. Khi toggle thi write-
 *      through (set Redis + hot cache ngay lap tuc, khong doi TTL).
 *   3. DB `rate_limit_settings` — single source of truth, doc khi Redis
 *      miss hoac Redis down.
 *
 * Fail-OPEN: neu 3 tier deu fail (Redis down + DB fail), `isRateLimitDisabled`
 * tra `false` → middleware van ap dung rate-limit nhu binh thuong. An
 * toan hon fail-closed (tat rate limit khi config khong doc duoc).
 */
import { getRedis } from '../cache/redisClient.js';
import { logger } from '../logger/logger.js';
import {
  RATE_LIMIT_KEYS,
  type RateLimitKey,
} from '../../database/entities/RateLimitSetting.js';

/** State nho gon trong hot cache, tranh pull nhieu field tu DB moi lan. */
export interface RateLimitHotState {
  isDisabled: boolean;
  /** Epoch ms — null = manual re-enable. Da qua = tu dong enable. */
  expiresAt: number | null;
}

/** Redis key prefix cho raw cache. */
const REDIS_KEY_PREFIX = 'ratelimit:config:';
/** TTL mac dinh cho Redis cache (giay). */
const REDIS_TTL_SECONDS = 600;

/** Hot cache in-memory — module singleton, lazy init. */
const HOT_CACHE: Map<RateLimitKey, RateLimitHotState> = new Map();

/** Reset hot cache (dung cho test va khi reload config). */
export function resetRateLimitHotCache(): void {
  HOT_CACHE.clear();
}

/** Set direct cho test va worker auto re-enable. */
export function setRateLimitState(key: RateLimitKey, state: RateLimitHotState): void {
  HOT_CACHE.set(key, state);
}

/**
 * Check O(1) co dang `skip()` cua express-rate-limit.
 *
 * - Cache empty → tra false (default enabled, an toan fail-open).
 * - `isDisabled=true` + expiresAt chua qua → tra true.
 * - `isDisabled=true` + expiresAt da qua → tra false (worker nho chua xu ly).
 * - `isDisabled=false` → tra false (enabled).
 */
export function isRateLimitDisabled(key: RateLimitKey): boolean {
  const state = HOT_CACHE.get(key);
  if (!state) return false;
  if (!state.isDisabled) return false;
  if (state.expiresAt !== null && state.expiresAt <= Date.now()) return false;
  return true;
}

/** Snapshot toan bo state (cho admin UI GET). */
export function getAllRateLimitStates(): Array<{
  key: RateLimitKey;
  isDisabled: boolean;
  expiresAt: number | null;
}> {
  return RATE_LIMIT_KEYS.map((k) => {
    const s = HOT_CACHE.get(k);
    return {
      key: k,
      isDisabled: s?.isDisabled ?? false,
      expiresAt: s?.expiresAt ?? null,
    };
  });
}

/** Lay raw value tu Redis (type-safe wrapper). */
async function readRedisState(key: RateLimitKey): Promise<RateLimitHotState | null> {
  const c = await getRedis();
  if (!c) return null;
  try {
    const raw = await c.get(`${REDIS_KEY_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RateLimitHotState>;
    return {
      isDisabled: Boolean(parsed.isDisabled),
      expiresAt:
        typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)
          ? parsed.expiresAt
          : null,
    };
  } catch (err) {
    logger.warn(
      { err: (err as Error).message, key },
      'rateLimitConfig.readRedisState failed',
    );
    return null;
  }
}

/**
 * Refresh hot cache tu Redis. Neu Redis miss → doc DB (signature cho phep
 * caller inject `loadFromDb` de test, production su dung default).
 *
 * KHONG throw — refresh fail = keep old cache (fail-OPEN ơ tang 3).
 */
export async function refreshRateLimitConfig(opts?: {
  loadFromDb?: (key: RateLimitKey) => Promise<RateLimitHotState | null>;
}): Promise<void> {
  const loadFromDb =
    opts?.loadFromDb ?? (await importDefaultDbLoader()).loadFromDb;

  await Promise.all(
    RATE_LIMIT_KEYS.map(async (k) => {
      const fromRedis = await readRedisState(k);
      if (fromRedis) {
        HOT_CACHE.set(k, fromRedis);
        return;
      }
      // Redis miss → DB fallback.
      try {
        const fromDb = await loadFromDb(k);
        if (fromDb) {
          HOT_CACHE.set(k, fromDb);
        } else {
          HOT_CACHE.set(k, { isDisabled: false, expiresAt: null });
        }
      } catch (err) {
        logger.warn(
          { err: (err as Error).message, key: k },
          'rateLimitConfig.loadFromDb failed — keeping previous state',
        );
      }
    }),
  );
}

/** Lazy require DB loader de tranh vong import. */
async function importDefaultDbLoader(): Promise<{
  loadFromDb: (key: RateLimitKey) => Promise<RateLimitHotState | null>;
}> {
  const mod = await import('../http/rateLimitConfigDbLoader.js');
  return { loadFromDb: mod.loadFromDb };
}
