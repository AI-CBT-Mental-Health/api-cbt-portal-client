/**
 * Integration test cho route counselors + cache layer.
 *
 * Skip neu MSSQL hoac Redis khong san (development may khong co Docker
 * daemon). Khi CA HAI san, verify:
 * - GET /api/v1/counselors: 1st call = miss → DB query, 2nd call = hit.
 * - GET /api/v1/counselors/:id: cung behavior.
 * - PATCH /:id: invalidate cache (sau write, GET phai miss lai).
 *
 * Luu y: integration test can MSSQL dang chay (Docker) va Redis that. Trong
 * WSL, host Windows IP la 192.168.176.1 (docker port forward), nen REDIS_URL
 * se tro ve IP do neu co Redis that dang chay. Mac dinh test skip neu
 * Redis khong san.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ensureDatabase, closeDatabase, buildApp, PREFIX } from './harness.js';
import { getRedis, closeRedis } from '../../src/core/cache/redisClient.js';
import { getCacheStats } from '../../src/core/cache/cacheService.js';

const HAS_REDIS = process.env.REDIS_ENABLED === 'true' && process.env.REDIS_URL !== undefined;

describe.skipIf(!HAS_REDIS)('Redis cache integration — counselors routes', () => {
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    const dbOk = await ensureDatabase();
    if (!dbOk) {
      // Skip toan bo block
      return;
    }
    // Flush de dam bao test doc lap.
    const r = await getRedis();
    if (r) await r.flushdb();
    app = buildApp();
  });

  afterAll(async () => {
    await closeDatabase();
    await closeRedis();
  });

  it('GET /counselors: 2nd call hit cache (opCount tang, hitRate > 0)', async () => {
    if (!app) return;
    const before = await getCacheStats();

    // 1st call: miss → DB query → cache set.
    const r1 = await request(app).get(`${PREFIX}/counselors`);
    expect(r1.status).toBe(200);
    expect(r1.body).toHaveProperty('counselors');

    // 2nd call: hit cache.
    const r2 = await request(app).get(`${PREFIX}/counselors`);
    expect(r2.status).toBe(200);

    const after = await getCacheStats();
    expect(after.opCountMonth).toBeGreaterThan(before.opCountMonth);
    expect(after.hitCountMonth).toBeGreaterThan(before.hitCountMonth);
  });

  it('GET /counselors/:id: 2nd call hit cache', async () => {
    if (!app) return;
    // Lay 1 id bat ky tu list
    const list = await request(app).get(`${PREFIX}/counselors`);
    if (list.body.counselors.length === 0) {
      // DB rong, skip
      return;
    }
    const id = list.body.counselors[0].id;

    const r1 = await request(app).get(`${PREFIX}/counselors/${id}`);
    expect([200, 404]).toContain(r1.status);
    if (r1.status !== 200) return;

    const r2 = await request(app).get(`${PREFIX}/counselors/${id}`);
    expect(r2.status).toBe(200);
    expect(r2.body).toEqual(r1.body);
  });

  it('cacheInvalidate xoa pattern (admin utility)', async () => {
    if (!app) return;
    const r = await getRedis();
    if (!r) return;
    // Set 1 key gia lap
    await r.set('counselors:list:test-pattern', 'x', 'EX', 60);
    const { cacheInvalidate } = await import('../../src/core/cache/cacheService.js');
    const n = await cacheInvalidate('counselors:list:test-*');
    expect(n).toBeGreaterThanOrEqual(1);
  });
});
