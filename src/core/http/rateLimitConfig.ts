/**
 * Rate-limit runtime config — hot cache + Redis cache layer + DB fallback.
 *
 * Pattern 3 tier giúp middleware `core/http/rateLimit.ts` chỉ cần O(1)
 * check trong `skip()` của express-rate-limit (không query DB mỗi request):
 *
 *   1. Hot cache (Map in-memory, module-level) — duy nhất trong 1 process.
 *      Đọc O(1), dùng cho skip() per-request.
 *   2. Redis cache (TTL 10 phút) — share giữa cac Node instance, refresh
 *      bằng `refreshRateLimitConfig` polling 30s. Khi toggle thì write-
 *      through (set Redis + hot cache ngay lập tức, không đổi TTL).
 *   3. DB `rate_limit_settings` — single source of truth, đọc khi Redis
 *      miss hoặc Redis down.
 *
 * Fail-OPEN: nếu 3 tier đều fail (Redis down + DB fail), `isRateLimitDisabled`
 * tra `false` → middleware vẫn áp dụng rate-limit như bình thường. An
 * toàn hơn fail-closed (tắt rate limit khi config không đọc được).
 */
import { getRedis } from '../cache/redisClient.js';
import { logger } from '../logger/logger.js';
import {
  RATE_LIMIT_KEYS,
  type RateLimitKey,
} from '../../database/rateLimitKeys.js';

/** State nhỏ gọn trong hot cache, tránh pull nhiều field từ DB mỗi lần. */
export interface RateLimitHotState {
  isDisabled: boolean;
  /** Epoch ms — null = manual re-enable. Đã qua = tự động enable. */
  expiresAt: number | null;
}

/** Redis key prefix cho raw cache. */
const REDIS_KEY_PREFIX = 'ratelimit:config:';

/** Hot cache in-memory — module singleton, lazy init. */
const HOT_CACHE: Map<RateLimitKey, RateLimitHotState> = new Map();

/** Reset hot cache (dùng cho test và khi reload config). */
export function resetRateLimitHotCache(): void {
  HOT_CACHE.clear();
}

/** Set direct cho test và worker auto re-enable. */
export function setRateLimitState(key: RateLimitKey, state: RateLimitHotState): void {
  HOT_CACHE.set(key, state);
}

/**
 * Check O(1) có dạng `skip()` của express-rate-limit.
 *
 * - Cache empty → trả false (default enabled, an toàn fail-open).
 * - `isDisabled=true` + expiresAt chưa qua → trả true.
 * - `isDisabled=true` + expiresAt đã qua → trả false (worker nhớ chưa xử lý).
 * - `isDisabled=false` → trả false (enabled).
 */
export function isRateLimitDisabled(key: RateLimitKey): boolean {
  const state = HOT_CACHE.get(key);
  if (!state) return false;
  if (!state.isDisabled) return false;
  if (state.expiresAt !== null && state.expiresAt <= Date.now()) return false;
  return true;
}

/** Snapshot toàn bộ state (cho admin UI GET). */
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

/** Lấy raw value từ Redis (type-safe wrapper). */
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
 * Refresh hot cache từ Redis. Nếu Redis miss → đọc DB (signature cho phép
 * caller inject `loadFromDb` để test, production sử dụng default).
 *
 * KHÔNG throw — refresh fail = keep old cache (fail-OPEN ở tầng 3).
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

/** Lazy require DB loader để tránh vòng import. */
async function importDefaultDbLoader(): Promise<{
  loadFromDb: (key: RateLimitKey) => Promise<RateLimitHotState | null>;
}> {
  const mod = await import('../http/rateLimitConfigDbLoader.js');
  return { loadFromDb: mod.loadFromDb };
}
