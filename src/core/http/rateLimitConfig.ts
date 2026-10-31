/**
 * Rate-limit runtime config — hot cache + Redis cache layer + DB fallback.
 *
 * ## Mặc định TẮT (opt-in)
 *
 * Mọi limiter chỉ chạy khi admin bật rõ ràng qua
 * `PATCH /admin/rate-limit/toggle`. Không có row, cache rỗng, Redis/DB lỗi,
 * hay hết hạn `expiresAt` → limiter TẮT.
 *
 * Pattern 3 tier giúp middleware `core/http/rateLimit.ts` chỉ cần O(1)
 * check trong `skip()` của express-rate-limit (không query DB mỗi request):
 *
 *   1. Hot cache (Map in-memory, module-level) — duy nhất trong 1 process.
 *   2. Redis cache (TTL 10 phút) — share giữa các Node instance, refresh
 *      bằng `refreshRateLimitConfig` polling 30s. Toggle thì write-through.
 *   3. DB `rate_limit_settings` — single source of truth, đọc khi Redis miss.
 */
import { getRedis } from '../cache/redisClient.js';
import { logger } from '../logger/logger.js';
import { RATE_LIMIT_KEYS, type RateLimitKey } from '../../database/rateLimitKeys.js';

/** State nhỏ gọn trong hot cache, tránh pull nhiều field từ DB mỗi lần. */
export interface RateLimitHotState {
  isEnabled: boolean;
  /** Epoch ms — null = bật đến khi admin tắt. Đã qua = tự động tắt. */
  expiresAt: number | null;
}

/** State mặc định khi chưa có cấu hình: limiter TẮT. */
export const DEFAULT_RATE_LIMIT_STATE: Readonly<RateLimitHotState> = Object.freeze({
  isEnabled: false,
  expiresAt: null,
});

/** Redis key prefix cho raw cache. */
export const RATE_LIMIT_REDIS_KEY_PREFIX = 'ratelimit:config:';

/** Hot cache in-memory — module singleton, lazy init. */
const HOT_CACHE: Map<RateLimitKey, RateLimitHotState> = new Map();

/** Reset hot cache (dùng cho test và khi reload config). */
export function resetRateLimitHotCache(): void {
  HOT_CACHE.clear();
}

/** Set direct cho route toggle và worker auto-expire. */
export function setRateLimitState(key: RateLimitKey, state: RateLimitHotState): void {
  HOT_CACHE.set(key, { isEnabled: state.isEnabled, expiresAt: state.expiresAt });
}

/**
 * Check O(1) — dùng trong `skip()` của express-rate-limit và chat socket.
 *
 * Chỉ trả `true` khi admin đã bật VÀ chưa hết hạn. Mọi trường hợp khác
 * (cache rỗng, đã tắt, hết hạn) → `false`.
 */
export function isRateLimitEnabled(key: RateLimitKey): boolean {
  const state = HOT_CACHE.get(key);
  if (!state?.isEnabled) return false;
  if (state.expiresAt !== null && state.expiresAt <= Date.now()) return false;
  return true;
}

/** Snapshot toàn bộ state. */
export function getAllRateLimitStates(): Array<{
  key: RateLimitKey;
  isEnabled: boolean;
  expiresAt: number | null;
}> {
  return RATE_LIMIT_KEYS.map((k) => {
    const s = HOT_CACHE.get(k) ?? DEFAULT_RATE_LIMIT_STATE;
    return { key: k, isEnabled: s.isEnabled, expiresAt: s.expiresAt };
  });
}

/** Parse payload Redis — chấp nhận đúng shape mới, còn lại coi như miss. */
export function parseRedisState(raw: string): RateLimitHotState | null {
  try {
    const parsed = JSON.parse(raw) as Partial<RateLimitHotState> | null;
    if (!parsed || typeof parsed.isEnabled !== 'boolean') return null;
    return {
      isEnabled: parsed.isEnabled,
      expiresAt:
        typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)
          ? parsed.expiresAt
          : null,
    };
  } catch {
    return null;
  }
}

/** Lấy raw value từ Redis (type-safe wrapper). */
async function readRedisState(key: RateLimitKey): Promise<RateLimitHotState | null> {
  const c = await getRedis();
  if (!c) return null;
  try {
    const raw = await c.get(`${RATE_LIMIT_REDIS_KEY_PREFIX}${key}`);
    return raw ? parseRedisState(raw) : null;
  } catch (err) {
    logger.warn({ err: (err as Error).message, key }, 'rateLimitConfig.readRedisState failed');
    return null;
  }
}

/**
 * Refresh hot cache từ Redis. Nếu Redis miss → đọc DB (caller có thể inject
 * `loadFromDb` để test). DB không có row → state mặc định (TẮT).
 *
 * KHÔNG throw — DB lỗi thì giữ state cũ của key đó.
 */
export async function refreshRateLimitConfig(opts?: {
  loadFromDb?: (key: RateLimitKey) => Promise<RateLimitHotState | null>;
}): Promise<void> {
  const loadFromDb = opts?.loadFromDb ?? (await importDefaultDbLoader()).loadFromDb;

  await Promise.all(
    RATE_LIMIT_KEYS.map(async (k) => {
      const fromRedis = await readRedisState(k);
      if (fromRedis) {
        HOT_CACHE.set(k, fromRedis);
        return;
      }
      try {
        const fromDb = await loadFromDb(k);
        HOT_CACHE.set(k, fromDb ?? { ...DEFAULT_RATE_LIMIT_STATE });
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
