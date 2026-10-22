/**
 * Integration test cho module đã migrate sang Drizzle (Pha 2).
 *
 * Verify hành vi thực tế với MSSQL container:
 * 1. `home_videos` — GET public qua HTTP; upsert/soft-delete/khôi phục qua
 *    `HomeVideoService` (write path Drizzle: `.output()`, `.top()`).
 * 2. `rate_limit_settings` — đọc qua `loadKeyFromDb` (Drizzle), giá trị
 *    `expires_at` chuyển đúng sang epoch ms.
 * 3. `audit_logs` — `DrizzleAuditService.record` ghi đúng `metadata` JSON.
 *
 * ## Vì sao test này **không** skip âm thầm
 *
 * Trước đây `ensureDatabase()` trả `false` khi không kết nối được DB, các
 * test con `return` sớm → **vẫn báo pass**. Kết hợp với lỗi
 * `Cannot find module '.../enum-registry.js'` (TypeORM load migration bằng
 * `import()` native, bypass resolver của Vite), toàn bộ integration test
 * chưa từng chạy thật.
 *
 * Giờ: `execArgv: ['--import', 'tsx/esm']` trong `vitest.config.ts` cho phép
 * load migration, và test đầu tiên **fail loudly** nếu DB không sẵn.
 *
 * Mọi test đều tự dọn dữ liệu trong `finally` (hoặc khôi phục row đã seed),
 * nên chạy lặp lại không tích rác.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like } from 'drizzle-orm';

import { ensureDatabase, closeDatabase, buildApp, PREFIX } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { rateLimitSettings } from '../../src/database/drizzle/schema.js';
import { auditLogs, homeVideos } from '../../src/database/drizzle/schema.js';
import { loadKeyFromDb } from '../../src/core/http/rateLimitConfigDbLoader.js';
import { DrizzleAuditService } from '../../src/modules/audit/application/DrizzleAuditService.js';
import { HomeVideoService } from '../../src/modules/home-videos/application/HomeVideoService.js';
import { normalizeVideoUrl } from '../../src/modules/home-videos/application/videoUrl.js';

describe('Pha 2 — module đã migrate sang Drizzle', () => {
  let app: ReturnType<typeof buildApp>;
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
    if (!dbOk) return;
    app = buildApp();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  /**
   * Guard chống "skip âm thầm".
   *
   * Nếu MSSQL không sẵn, `ensureDatabase()` trả false → các test con return
   * sớm và **vẫn báo pass** → che mất việc test thực sự chưa chạy.
   * Test này fail loudly nếu DB không kết nối được, khiến CI bắt được.
   */
  it('MSSQL container sẵn sàng (bắt buộc cho các test còn lại)', () => {
    expect(dbOk).toBe(true);
  });

  it('home-videos: GET public trả envelope { video }', async () => {
    if (!dbOk) return;
    const request = (await import('supertest')).default;
    const res = await request(app).get(`${PREFIX}/home-videos`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('video');
    // `video` là null (chưa cấu hình) hoặc object — cả 2 đều hợp lệ.
    if (res.body.video !== null) {
      expect(res.body.video).toHaveProperty('embedUrl');
      expect(res.body.video).toHaveProperty('poster');
      expect(typeof res.body.video.published).toBe('boolean');
    }
  });

  /**
   * Write path qua **service layer** (không qua HTTP).
   *
   * ## Vì sao không gọi HTTP POST
   *
   * Route `/content-admin/home-videos` bọc `requireAuth` + `roleGuard('admin',
   * 'supervisor')`. Test này không login (không muốn phụ thuộc seed user +
   * cookie jar), nên POST luôn trả `403` → **không chứng minh được** write path
   * Drizzle hoạt động.
   *
   * Test service layer verify đúng thứ cần verify: `HomeVideoService.upsert`
   * ghi/đọc qua Drizzle (`.output()` của MSSQL, `.top()` thay `.limit()`).
   * Phần auth của HTTP layer đã có test riêng ở module auth.
   */
  it('home-videos: service upsert → đọc lại được (write path Drizzle)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const service = new HomeVideoService(db);

    // Dọn row cũ để test chạy lặp lại vẫn độc lập.
    await db.delete(homeVideos).where(like(homeVideos.id, 'hv-test-%'));

    try {
      const normalized = normalizeVideoUrl(
        'youtube',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      );
      expect(normalized).not.toBeNull();

      // 1. INSERT (chưa có row) → `.insert().output()` phải trả về row.
      const created = await service.upsert({
        id: 'hv-test-1',
        title: 'Video test',
        durationLabel: null,
        provider: 'youtube',
        src: normalized!.src,
        poster: normalized!.defaultPoster,
        posterPublicId: null,
        videoPublicId: null,
        published: true,
      });
      expect(created.id).toBe('hv-test-1');
      expect(created.published).toBe(true);
      expect(created.embedUrl).toContain('youtube.com/embed');

      // 2. UPDATE (row đã có) → `.update().output()` phải trả về row mới.
      const updated = await service.upsert({
        id: 'hv-test-1',
        title: 'Video test (đã sửa)',
        durationLabel: '03:33',
        provider: 'youtube',
        src: normalized!.src,
        poster: normalized!.defaultPoster,
        posterPublicId: null,
        videoPublicId: null,
        published: false,
      });
      expect(updated.id).toBe('hv-test-1');
      expect(updated.title).toBe('Video test (đã sửa)');
      expect(updated.durationLabel).toBe('03:33');
      expect(updated.published).toBe(false);

      // 3. soft-delete rồi upsert lại → phải được khôi phục (`deleted_at` = null).
      await service.softDeleteCurrent();
      const afterDelete = await service.getPublished();
      expect(afterDelete).toBeNull();

      const restored = await service.upsert({
        id: 'hv-test-1',
        title: 'Video test (khôi phục)',
        durationLabel: null,
        provider: 'youtube',
        src: normalized!.src,
        poster: normalized!.defaultPoster,
        posterPublicId: null,
        videoPublicId: null,
        published: true,
      });
      expect(restored.title).toBe('Video test (khôi phục)');
      expect(await service.getPublished()).not.toBeNull();
    } finally {
      // Dọn dẹp dù pass hay fail.
      await db.delete(homeVideos).where(like(homeVideos.id, 'hv-test-%'));
    }
  });

  /**
   * `rate_limit_settings` có **unique index trên `setting_key`** và DB dev
   * đã seed sẵn 3 row (`general` / `auth` / `clinical`).
   *
   * Vì vậy test **không insert** row mới (sẽ vi phạm unique index) mà
   * update row có sẵn rồi **khôi phục lại** trong `finally` — nhờ vậy
   * test chạy lặp lại vẫn cho kết quả giống nhau.
   */
  async function withSettingKey<T>(
    key: 'general' | 'auth' | 'clinical',
    patch: Partial<typeof rateLimitSettings.$inferInsert>,
    run: () => Promise<T>,
  ): Promise<T> {
    const db = await getDb();

    // Lưu trạng thái gốc để khôi phục.
    const original = await db
      .select({
        id: rateLimitSettings.id,
        isDisabled: rateLimitSettings.isDisabled,
        disabledReason: rateLimitSettings.disabledReason,
        disabledBy: rateLimitSettings.disabledBy,
        expiresAt: rateLimitSettings.expiresAt,
        deletedAt: rateLimitSettings.deletedAt,
      })
      .top(1)
      .from(rateLimitSettings)
      .where(eq(rateLimitSettings.settingKey, key));

    const before = original[0];
    // DB chưa seed row này → không có gì để patch.
    expect(before, `thiếu row seed cho setting_key='${key}'`).toBeDefined();
    if (!before) throw new Error(`thiếu row seed cho setting_key='${key}'`);

    await db
      .update(rateLimitSettings)
      .set({
        ...patch,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(rateLimitSettings.settingKey, key));

    try {
      return await run();
    } finally {
      // Khôi phục đúng trạng thái ban đầu.
      await db
        .update(rateLimitSettings)
        .set({
          isDisabled: before.isDisabled,
          disabledReason: before.disabledReason,
          disabledBy: before.disabledBy,
          expiresAt: before.expiresAt,
          deletedAt: before.deletedAt,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(rateLimitSettings.settingKey, key));
    }
  }

  it('rate_limit_settings: loadKeyFromDb đọc đúng + quy đổi expires_at', async () => {
    if (!dbOk) return;

    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();

    const state = await withSettingKey(
      'general',
      {
        isDisabled: true,
        disabledReason: 'integration test',
        disabledBy: 'u-test',
        expiresAt,
        deletedAt: null,
      },
      async () => {
        const db = await getDb();
        return loadKeyFromDb(db, 'general');
      },
    );

    expect(state).not.toBeNull();
    expect(state?.isDisabled).toBe(true);
    // `expires_at` là `datetime2(0)` → MSSQL chỉ giữ độ chính xác tới **giây**,
    // nên giá trị đọc về bị làm tròn (±1s) so với giá trị ta ghi.
    // `RateLimitHotState.expiresAt` phải là **epoch ms** (number), không phải
    // chuỗi ISO — assert theo đơn vị epoch ms đúng với ±1s.
    const TOLERANCE_MS = 1_000;
    expect(state?.expiresAt).toBeGreaterThan(Date.now() - TOLERANCE_MS);
    expect(state?.expiresAt).toBeLessThanOrEqual(
      Date.now() + 3_600_000 + TOLERANCE_MS,
    );
  });

  it('rate_limit_settings: row đã soft-delete không được đọc', async () => {
    if (!dbOk) return;

    const state = await withSettingKey(
      'auth',
      {
        isDisabled: true,
        disabledReason: 'will be soft-deleted',
        disabledBy: 'u-test',
        deletedAt: new Date().toISOString(),
      },
      async () => {
        const db = await getDb();
        return loadKeyFromDb(db, 'auth');
      },
    );

    expect(state).toBeNull();
  });

  it('audit_logs: DrizzleAuditService ghi đúng metadata JSON', async () => {
    if (!dbOk) return;
    const db = await getDb();
    const audit = new DrizzleAuditService(db);

    const entityId = 'integration-test-entity';
    await audit.record({
      actorId: 'u-test',
      action: 'create',
      entity: 'integration_test',
      entityId,
      metadata: { count: 2, flag: true, label: 'tiếng Việt' },
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
    });

    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, entityId));
    expect(rows.length).toBe(1);

    const row = rows[0];
    expect(row?.actorId).toBe('u-test');
    expect(row?.action).toBe('create');
    // `metadata` là `ntext` → lưu JSON string.
    expect(typeof row?.metadata).toBe('string');
    expect(JSON.parse(row?.metadata ?? '{}')).toEqual({
      count: 2,
      flag: true,
      label: 'tiếng Việt',
    });

    await db.delete(auditLogs).where(eq(auditLogs.entityId, entityId));
  });
});
