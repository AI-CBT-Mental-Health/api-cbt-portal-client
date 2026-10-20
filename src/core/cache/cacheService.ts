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
 * Lock-free: cost state chi in-memory, accept reset khi process restart.
 * Khi can multi-instance aggregate: chuyen sang Redis INCRBY.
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

function recordCost(op: 'get' | 'set' | 'delete', count: number): void {
  resetIfNewMonth();
  const vnd =
    op === 'delete' ? COST_VND_PER_DELETE * count : (COST_VND_PER_1K_OPS / 1_000) * count;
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
  if (hit) COST.hitCount += 1;
  else COST.missCount += 1;
  if (KEY_HITS.size < MAX_KEY_HITS || KEY_HITS.has(key)) {
    const cur = KEY_HITS.get(key) ?? { hits: 0, misses: 0 };
    if (hit) cur.hits += 1;
    else cur.misses += 1;
    KEY_HITS.set(key, cur);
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
  const c = await getRedis();
  if (!c) return 0;
  try {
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
 * "not found"永远). Caller tu xu ly 404.
 */
export async function cachedRead<T>(
  key: string,
  loader: () => Promise<T>,
  ttlSec?: number,
): Promise<{ data: T; hit: boolean }> {
  const cached = await cacheGet<T>(key);
  if (cached.hit && cached.value !== null) {
    return { data: cached.value, hit: true };
  }
  const data = await loader();
  if (data !== null && data !== undefined) {
    await cacheSet(key, data, ttlSec);
  }
  return { data, hit: false };
}

/**
 * Hash query thanh key determinist. Dung cho search/filter parameters
 * (tranh cache key dai va chua ky tu dat biet).
 *
 * Vi du: `cachedRead('counselors:match:' + queryHash(q), ...)`
 */
export function queryHash(obj: unknown): string {
  return createHash('sha1').update(JSON.stringify(obj)).digest('base64url').slice(0, 16);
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
  const topKeys = [...KEY_HITS.entries()]
    .sort((a, b) => b[1].hits + b[1].misses - (a[1].hits + a[1].misses))
    .slice(0, 10)
    .map(([k, v]) => ({ key: k, hits: v.hits, misses: v.misses }));
  const totalLookups = COST.hitCount + COST.missCount;
  const perInstanceVnd =
    env.REDIS_INSTANCE_COUNT > 0 ? COST.vndSpent / env.REDIS_INSTANCE_COUNT : 0;
  return {
    enabled: env.REDIS_ENABLED,
    connected: c?.status === 'ready',
    vndSpentMonth: Math.round(COST.vndSpent * 100) / 100,
    budgetVnd: env.REDIS_MONTHLY_BUDGET_VND,
    budgetUtilization:
      env.REDIS_MONTHLY_BUDGET_VND > 0 ? COST.vndSpent / env.REDIS_MONTHLY_BUDGET_VND : 0,
    opCountMonth: COST.opCount,
    hitCountMonth: COST.hitCount,
    missCountMonth: COST.missCount,
    hitRate: totalLookups > 0 ? COST.hitCount / totalLookups : 0,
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
    void getCacheStats().then((s) => {
      logger.info({ cache: s }, 'Redis periodic stats');
    }).catch((err) => {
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
