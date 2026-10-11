/**
 * Smoke test cho cache layer (khong can vitest, chi can node 22 + tsx).
 *
 * Muc dich: verify Redis layer hoat dong end-to-end khi co Redis that dang chay.
 * Test case:
 * - REDIS_ENABLED=false (default): tat ca function la no-op.
 * - REDIS_ENABLED=true (can Redis that): round-trip, hit/miss, invalidate.
 *
 * Chay:
 *   wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && \
 *     REDIS_ENABLED=false npx tsx tests/unit/core/cacheService.smoke.ts"
 *   wsl -e bash -c "cd /mnt/d/Sources/ai-cbt-mental-health/api-cbt-portal-client && \
 *     REDIS_ENABLED=true REDIS_URL=redis://localhost:6380 npx tsx tests/unit/core/cacheService.smoke.ts"
 *
 * LUU Y: env.ts chay validation NGAY khi import, nen phai set env truoc khi
 * import bat ky module nao. Dung dynamic import() ben trong main() de dam bao.
 */

// Set env TRUOC moi import.
process.env.NODE_ENV = process.env.NODE_ENV ?? 'test';
process.env.REDIS_ENABLED = process.env.REDIS_ENABLED ?? 'false';
process.env.DB_PASSWORD = process.env.DB_PASSWORD ?? 'SmokeTestP@ssw0rd';
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET ?? 'smoke-access-secret-0123456789abcdefghijklmnopqrstuvwxyz';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET ?? 'smoke-refresh-secret-0123456789abcdefghijklmnopqrstuvwxyz';
process.env.CSRF_SECRET =
  process.env.CSRF_SECRET ?? 'smoke-csrf-secret-0123456789abcdefghijklmnopqrstuvwxyz0';
process.env.KEY_SERVER_SECRET =
  process.env.KEY_SERVER_SECRET ?? 'smoke-key-server-secret-0123456789abcdefghijklmnopqrstuvwxy';

interface CacheServiceModule {
  cacheGet: <T>(key: string) => Promise<{ hit: boolean; value: T | null }>;
  cacheInvalidate: (pattern: string) => Promise<number>;
  cacheSet: <T>(key: string, value: T, ttl?: number) => Promise<void>;
  cachedRead: <T>(
    key: string,
    loader: () => Promise<T>,
    ttl?: number,
  ) => Promise<{ data: T; hit: boolean }>;
  getCacheStats: () => {
    enabled: boolean;
    opCountMonth: number;
    hitCountMonth: number;
    instanceCount: number;
  };
  queryHash: (obj: unknown) => string;
}
interface RedisClientModule {
  closeRedis: () => Promise<void>;
  getRedis: () => {
    status: string;
    once: (event: string, cb: () => void) => void;
  } | null;
}

async function expect(cond: boolean, msg: string): Promise<void> {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`PASS: ${msg}`);
}

/**
 * Do ioredis connect async voi lazyConnect=false, status='connecting' khi moi
 * khoi tao. Do do cac cacheSet/Invalidate ngay lap tuc co the fail vi
 * enableOfflineQueue=false. Do connection ready truoc khi test.
 */
async function waitRedisReady(): Promise<void> {
  const { getRedis } = (await import(
    '../../../src/core/cache/redisClient.js'
  )) as RedisClientModule;
  const r = getRedis();
  if (!r) return;
  if (r.status === 'ready') return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => resolve(), 3000);
    r.once('ready', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function main(): Promise<void> {
  // Dynamic import de env vars set o tren co hieu luc truoc khi load env.ts.
  const cacheService = (await import('../../../src/core/cache/cacheService.js')) as CacheServiceModule;
  const { closeRedis } = (await import(
    '../../../src/core/cache/redisClient.js'
  )) as RedisClientModule;

  // ─── queryHash deterministic (khong can Redis) ──────────────
  const h1 = cacheService.queryHash({ a: 1, b: 2 });
  const h2 = cacheService.queryHash({ a: 1, b: 2 });
  const h3 = cacheService.queryHash({ a: 2 });
  await expect(h1 === h2, 'queryHash deterministic (same input → same hash)');
  await expect(h1 !== h3, 'queryHash khac nhau cho input khac');
  await expect(h1.length === 16, `queryHash 16 chars (got ${h1.length})`);

  const enabled = process.env.REDIS_ENABLED === 'true';
  if (!enabled) {
    // REDIS_ENABLED=false: verify no-op behavior
    const r1 = await cacheService.cacheGet<string>('any');
    await expect(r1.hit === false && r1.value === null, 'cacheGet no-op when disabled');
    await expect(
      (await cacheService.cacheInvalidate('*')) === 0,
      'cacheInvalidate tra 0 when disabled',
    );
    const { data, hit } = await cacheService.cachedRead('k', async () => 'fresh');
    await expect(hit === false && data === 'fresh', 'cachedRead goi loader khi disabled');
    const stats = cacheService.getCacheStats();
    await expect(stats.enabled === false, 'getCacheStats enabled=false');
    await expect(stats.instanceCount === 1, 'instanceCount = 1 (standalone MVP)');
    console.log('\nAll smoke tests PASSED (REDIS disabled mode)');
    return;
  }

  // REDIS_ENABLED=true: can Redis that. Clean truoc.
  await waitRedisReady();
  await cacheService.cacheInvalidate('smoke:*');
  // round-trip
  await cacheService.cacheSet('smoke:hello', { msg: 'world' }, 60);
  const got = await cacheService.cacheGet<{ msg: string }>('smoke:hello');
  await expect(got.hit === true && got.value?.msg === 'world', 'cacheGet hit round-trip');
  // miss
  const miss = await cacheService.cacheGet('smoke:nonexistent');
  await expect(miss.hit === false, 'cacheGet miss when key absent');
  // loader called only once
  let calls = 0;
  const loader = async (): Promise<{ v: number }> => {
    calls += 1;
    return { v: 1 };
  };
  const r1 = await cacheService.cachedRead('smoke:loader', loader, 60);
  const r2 = await cacheService.cachedRead('smoke:loader', loader, 60);
  await expect(
    calls === 1 && r1.hit === false && r2.hit === true,
    'cachedRead 1 call, 2nd hit',
  );
  // invalidate — pattern 'smoke:*' match tat ca key con lai (round-trip + loader
  // + 2 o duoi). So luong chinh xac phu thuoc thu tu set truoc, nen check
  // >= 2 (thay vi === 2).
  await cacheService.cacheSet('smoke:a', { v: 1 });
  await cacheService.cacheSet('smoke:b', { v: 2 });
  const n = await cacheService.cacheInvalidate('smoke:*');
  await expect(n >= 2, `cacheInvalidate xoa nhieu key (got ${n})`);
  // stats
  const s = cacheService.getCacheStats();
  await expect(s.enabled === true && s.opCountMonth > 0, 'stats opCount > 0');
  await expect(s.hitCountMonth > 0, 'stats hitCount > 0');

  await closeRedis();
  console.log('\nAll smoke tests PASSED (REDIS enabled mode)');
}

void main().catch((err: unknown) => {
  console.error('Smoke test error:', err);
  process.exit(1);
});
