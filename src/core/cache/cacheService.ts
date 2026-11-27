/**
 * Cache service — abstraction write-through + cache-aside + cost tracker.
 *
 * Pattern:
 * - Read: cache-aside. `cachedRead(key, loader, ttl)` — Redis hit return
 *   ngay, miss goi loader() doc DB roi set Redis voi TTL.
 * - Write: write-through invalidation. Sau khi DB commit OK, goi
 *   `cacheInvalidate(pattern)` de xoa cac key lien quan (SCAN + DEL).
 *
 * Layer nao can cache:
 * - Presentation route (vd counselors.routes.ts): boc GET bang cachedRead.
 * - Sau POST/PATCH/DELETE: invalidate pattern (vd 'counselor:*').
 *
 * Cost tracker (VND):
 * - Dem so operation (get/set/delete) theo thang UTC.
 * - Uoc tinh chi phi theo heuristic self-host (0.5 VND / 1K ops).
 * - Multi-instance: `REDIS_INSTANCE_COUNT` env cho cost-per-instance.
 *   Khi len Sentinel/Cluster cap nhat env len 3/6.
 *
 * Monthly aggregate counters use Redis; local counters remain a fallback.
 * Cost estimates are heuristics, not provider billing.
 */
import { createHash } from 'node:crypto';
import { getRedis } from './redisClient.js';
import { env } from '../../config/env.js';
import { logger } from '../logger/logger.js';

// ─── Public types ────────────────────────────────────────────────
export interface CacheReadResult<T> {
  hit: boolean;
  value: T | null;
}

export interface CacheStats {
  enabled: boolean;
  connected: boolean;
  metricsScope: 'shared' | 'local';
  costBasis: 'heuristic';
  vndSpentMonth: number;
  budgetVnd: number;
  budgetUtilization: number;
  opCountMonth: number;
  hitCountMonth: number;
  missCountMonth: number;
  hitRate: number;
  instanceCount: number;
  perInstanceVnd: number;
  topKeys: Array<{ key: string; hits: number; misses: number }>;
}

// ─── Cost tracking (VND) + multi-instance ────────────────────────
/** Heuristic don gia self-host Redis (0.5 VND / 1K ops). */
const COST_VND_PER_1K_OPS = 0.5;
/** Uoc tinh memory flush cost khi delete. */
const COST_VND_PER_DELETE = 0.05;

interface CostState {
  monthKey: string;
  vndSpent: number;
  opCount: number;
  hitCount: number;
  missCount: number;
}

const COST: CostState = {
  monthKey: monthKey(new Date()),
  vndSpent: 0,
  opCount: 0,
  hitCount: 0,
  missCount: 0,
};

/** Per-key hit/miss counter (cho topKeys metric). Gioi han 1000 key de trong. */
const KEY_HITS = new Map<string, { hits: number; misses: number }>();
const MAX_KEY_HITS = 1000;
const IN_FLIGHT = new Map<string, Promise<{ data: unknown; hit: boolean }>>();
let invalidationEpoch = 0;
const CACHE_EPOCH_KEY = 'v1:cache:epoch';
const PUBLISH_IF_CURRENT = `
if (redis.call('GET', KEYS[1]) or '0') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
return 1`;

function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function resetIfNewMonth(): void {
  const k = monthKey(new Date());
  if (k !== COST.monthKey) {
    COST.monthKey = k;
    COST.vndSpent = 0;
    COST.opCount = 0;
    COST.hitCount = 0;
    COST.missCount = 0;
    KEY_HITS.clear();
  }
}

async function recordShared(
  field: 'hits' | 'misses' | 'operations' | 'deletes',
  count: number,
): Promise<void> {
  try {
    const redis = await getRedis();
    if (!redis) return;
    const key = `v1:metrics:cache:${monthKey(new Date())}`;
    await redis.multi().hincrby(key, field, count).expire(key, 5_356_800).exec();
  } catch {
    logger.warn('Shared cache metrics unavailable');
  }
}

function recordCost(op: 'get' | 'set' | 'delete', count: number): void {
  void recordShared('operations', count);
  if (op === 'delete') void recordShared('deletes', count);
  resetIfNewMonth();
  const vnd = op === 'delete' ? COST_VND_PER_DELETE * count : (COST_VND_PER_1K_OPS / 1_000) * count;
  COST.vndSpent += vnd;
  COST.opCount += count;
  if (env.REDIS_MONTHLY_BUDGET_VND > 0 && COST.vndSpent > env.REDIS_MONTHLY_BUDGET_VND) {
    logger.warn(
      { vndSpent: COST.vndSpent, budget: env.REDIS_MONTHLY_BUDGET_VND },
      'Redis monthly budget exceeded',
    );
  }
}

function recordHit(key: string, hit: boolean): void {
  resetIfNewMonth();
  const group = key.startsWith('v1:content:')
    ? key.split(':').slice(0, 3).join(':')
    : key.startsWith('ai:')
      ? 'ai'
      : 'other';
  void recordShared(hit ? 'hits' : 'misses', 1);
  if (hit) COST.hitCount += 1;
  else COST.missCount += 1;
  if (KEY_HITS.size < MAX_KEY_HITS || KEY_HITS.has(group)) {
    const cur = KEY_HITS.get(group) ?? { hits: 0, misses: 0 };
    KEY_HITS.set(group, { hits: cur.hits + (hit ? 1 : 0), misses: cur.misses + (hit ? 0 : 1) });
  }
}

// ─── Public API: cache operations ────────────────────────────────

/**
 * Read cache-aside don gian. Tra null neu miss HOAC Redis down.
 *
 * KHONG throw — caller tu xu ly miss bang cach goi DB.
 */
export async function cacheGet<T>(key: string): Promise<CacheReadResult<T>> {
  const c = await getRedis();
  if (!c) return { hit: false, value: null };
  try {
    const raw = await c.get(key);
    recordCost('get', 1);
    const found = raw !== null;
    recordHit(key, found);
    if (!found) return { hit: false, value: null };
    return { hit: true, value: JSON.parse(raw) as T };
  } catch (err) {
    logger.warn({ err: (err as Error).message, key }, 'cacheGet failed');
    return { hit: false, value: null };
  }
}

/**
 * Write-through: set key voi TTL mac dinh (hoac override).
 *
 * KHONG throw — log warn neu fail. Write-through nghia la DB la source of
 * truth, Redis chi la read cache. Loi set khong can rollback DB.
 */
export async function cacheSet<T>(key: string, value: T, ttlSec?: number): Promise<void> {
  const c = await getRedis();
  if (!c) return;
  try {
    await c.set(key, JSON.stringify(value), 'EX', ttlSec ?? env.REDIS_DEFAULT_TTL_SECONDS);
    recordCost('set', 1);
  } catch (err) {
    logger.warn({ err: (err as Error).message, key }, 'cacheSet failed');
  }
}

/**
 * Invalidate keys theo pattern (SCAN + DEL an toan, khong block Redis).
 *
 * Tra ve so key da xoa. KHONG throw — goi duoc trong write handlers
 * ma khong lo loi phu.
 *
 * Pattern vi du: 'counselor:*', 'curricula:list:*', 'counselors:match:*'
 */
export async function cacheInvalidate(pattern: string): Promise<number> {
  invalidationEpoch += 1;
  IN_FLIGHT.clear();
  const c = await getRedis();
  if (!c) return 0;
  try {
    await c.incr(CACHE_EPOCH_KEY);
    let cursor = '0';
    let deleted = 0;
    do {
      const [next, keys] = await c.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
      cursor = next;
      if (keys.length > 0) {
        await c.del(...keys);
        deleted += keys.length;
      }
    } while (cursor !== '0');
    if (deleted > 0) recordCost('delete', deleted);
    return deleted;
  } catch (err) {
    logger.warn({ err: (err as Error).message, pattern }, 'cacheInvalidate failed');
    return 0;
  }
}

/**
 * Helper cache-aside pho bien:
 * 1. Try cacheGet(key) — hit return ngay (khong goi loader).
 * 2. Miss → goi loader() doc DB → cacheSet voi TTL → return.
 *
 * Loader tra gi? Neu null/undefined thi KHONG set Redis (tranh cache
 * "not found" indefinitely). Caller handles 404.
 */
export async function cachedRead<T>(
  key: string,
  loader: () => Promise<T>,
  ttlSec?: number,
): Promise<{ data: T; hit: boolean }> {
  const existing = IN_FLIGHT.get(key);
  if (existing) return existing as Promise<{ data: T; hit: boolean }>;
  const epoch = invalidationEpoch;
  const pending = (async (): Promise<{ data: T; hit: boolean }> => {
    const redis = await getRedis();
    let version: string | null = null;
    try {
      if (redis) version = (await redis.get(CACHE_EPOCH_KEY)) ?? '0';
    } catch {
      logger.warn('Cache version unavailable; reading source directly');
    }
    const cached = await cacheGet<T>(key);
    if (cached.hit && cached.value !== null) {
      let currentVersion: string | null = null;
      if (redis && version !== null) {
        try {
          currentVersion = (await redis.get(CACHE_EPOCH_KEY)) ?? '0';
        } catch {
          logger.warn('Cache version recheck failed; reading source directly');
        }
      }
      if (version === null || currentVersion !== version || epoch !== invalidationEpoch) {
        const data = await loader();
        return { data, hit: false };
      }
      return { data: cached.value, hit: true };
    }
    const data = await loader();
    if (
      data !== null &&
      data !== undefined &&
      epoch === invalidationEpoch &&
      redis &&
      version !== null
    ) {
      try {
        const ttl = Math.max(
          1,
          Math.ceil((ttlSec ?? env.REDIS_DEFAULT_TTL_SECONDS) * (0.9 + Math.random() * 0.2)),
        );
        const published = await redis.eval(
          PUBLISH_IF_CURRENT,
          2,
          CACHE_EPOCH_KEY,
          key,
          version,
          JSON.stringify(data),
          ttl,
        );
        if (published === 1) recordCost('set', 1);
      } catch {
        logger.warn('Cache publication failed; source data remains available');
      }
    }
    return { data, hit: false };
  })();
  IN_FLIGHT.set(key, pending);
  try {
    return await pending;
  } finally {
    if (IN_FLIGHT.get(key) === pending) IN_FLIGHT.delete(key);
  }
}

/**
 * Hash query thanh key determinist. Dung cho search/filter parameters
 * (tranh cache key dai va chua ky tu dat biet).
 *
 * Vi du: `cachedRead('counselors:match:' + queryHash(q), ...)`
 */
export function queryHash(obj: unknown): string {
  const serialized = JSON.stringify(obj, (_key, value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
      );
    }
    return value;
  });
  return createHash('sha1').update(serialized).digest('base64url').slice(0, 16);
}

// ─── Stats + periodic log ────────────────────────────────────────

/**
 * Snapshot stats hien tai (cho admin endpoint va periodic log).
 * Reset moi thang UTC.
 *
 * Async vi getRedis() tra Promise — giu duoc promise chain thay vi fire-
 * and-forget trong setInterval callback (kho debug race).
 */
export async function getCacheStats(): Promise<CacheStats> {
  resetIfNewMonth();
  const c = await getRedis();
  let shared: Record<string, string> | null = null;
  try {
    if (c) shared = await c.hgetall(`v1:metrics:cache:${monthKey(new Date())}`);
  } catch {
    logger.warn('Shared cache statistics unavailable; using local counters');
  }
  const hits = shared ? Number(shared.hits ?? 0) : COST.hitCount;
  const misses = shared ? Number(shared.misses ?? 0) : COST.missCount;
  const operations = shared ? Number(shared.operations ?? 0) : COST.opCount;
  const spent = shared
    ? (Math.max(0, operations - Number(shared.deletes ?? 0)) * COST_VND_PER_1K_OPS) / 1000 +
      Number(shared.deletes ?? 0) * COST_VND_PER_DELETE
    : COST.vndSpent;
  const topKeys = [...KEY_HITS.entries()]
    .sort((a, b) => b[1].hits + b[1].misses - (a[1].hits + a[1].misses))
    .slice(0, 10)
    .map(([k, v]) => ({ key: k, hits: v.hits, misses: v.misses }));
  const totalLookups = hits + misses;
  const perInstanceVnd = env.REDIS_INSTANCE_COUNT > 0 ? spent / env.REDIS_INSTANCE_COUNT : 0;
  return {
    enabled: env.REDIS_ENABLED,
    connected: c?.status === 'ready',
    metricsScope: shared ? 'shared' : 'local',
    costBasis: 'heuristic',
    vndSpentMonth: Math.round(spent * 100) / 100,
    budgetVnd: env.REDIS_MONTHLY_BUDGET_VND,
    budgetUtilization: env.REDIS_MONTHLY_BUDGET_VND > 0 ? spent / env.REDIS_MONTHLY_BUDGET_VND : 0,
    opCountMonth: operations,
    hitCountMonth: hits,
    missCountMonth: misses,
    hitRate: totalLookups > 0 ? hits / totalLookups : 0,
    instanceCount: env.REDIS_INSTANCE_COUNT,
    perInstanceVnd: Math.round(perInstanceVnd * 100) / 100,
    topKeys,
  };
}

let periodicLogHandle: NodeJS.Timeout | null = null;

/**
 * Log snapshot stats theo interval (mac dinh 1h). Goi 1 lan trong
 * server bootstrap, clear trong shutdown.
 */
export function startPeriodicLog(intervalMs: number = 60 * 60 * 1000): void {
  if (periodicLogHandle) return;
  periodicLogHandle = setInterval(() => {
    void getCacheStats()
      .then((s) => {
        logger.info({ cache: s }, 'Redis periodic stats');
      })
      .catch((err) => {
        logger.warn({ err: (err as Error).message }, 'Periodic stats collection failed');
      });
  }, intervalMs);
  // Khong can giu process song vi interval.
  periodicLogHandle.unref();
}

export function stopPeriodicLog(): void {
  if (periodicLogHandle) {
    clearInterval(periodicLogHandle);
    periodicLogHandle = null;
  }
}
