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
import { and, eq, like } from 'drizzle-orm';

import { ensureDatabase, closeDatabase, buildApp, PREFIX } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { rateLimitSettings } from '../../src/database/drizzle/schema.js';
import { auditLogs, homeVideos } from '../../src/database/drizzle/schema.js';
import { loadKeyFromDb } from '../../src/core/http/rateLimitConfigDbLoader.js';
import { DrizzleAuditService } from '../../src/modules/audit/application/DrizzleAuditService.js';
import { HomeVideoService } from '../../src/modules/home-videos/application/HomeVideoService.js';
import { normalizeVideoUrl } from '../../src/modules/home-videos/application/videoUrl.js';
import { HandoutCatalogService } from '../../src/modules/handout-catalog/application/HandoutCatalogService.js';
import { handoutDefinitions } from '../../src/database/drizzle/schema.js';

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
      // Chỉ assert row **của test** bị soft-delete — `getPublished()` trả về
      // video đang publish khác (seed `home-video-*`) nên không thể kỳ vọng null.
      const [deletedRow] = await db
        .select()
        .top(1)
        .from(homeVideos)
        .where(eq(homeVideos.id, 'hv-test-1'));
      expect(deletedRow?.deletedAt).not.toBeNull();
      expect(deletedRow?.published).toBe(false);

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
   * Bảo đảm có 1 row trong `rate_limit_settings` cho `key`.
   *
   * Lý do tồn tại: bảng này có **unique index trên `setting_key`**, và môi
   * trường dev có thể đã bị xoá sạch dữ liệu seed (bảng rỗng hoàn toàn). Test
   * không được phụ thuộc vào việc ai đó đã chạy `npm run seed` — nếu không, toàn
   * bộ suite fail chỉ vì dữ liệu vắng mặt.
   *
   * Idempotent: đã có row thì **không** insert (tránh vi phạm unique index).
   */
  async function ensureSettingKey(key: 'general' | 'auth' | 'clinical'): Promise<void> {
    const db = await getDb();
    const existing = await db
      .select({ id: rateLimitSettings.id })
      .top(1)
      .from(rateLimitSettings)
      .where(eq(rateLimitSettings.settingKey, key));

    if (existing.length > 0) return;

    await db.insert(rateLimitSettings).values({
      id: `rls-${key}`,
      settingKey: key,
      isEnabled: false,
      reason: null,
      changedBy: null,
      expiresAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  /**
   * `rate_limit_settings` có **unique index trên `setting_key`**, nên test
   * **không insert** row mới mà update row có sẵn rồi **khôi phục lại** trong
   * `finally` — nhờ vậy test chạy lặp lại vẫn cho kết quả giống nhau.
   *
   * Nếu row chưa tồn tại (DB dev bị xoá sạch), `ensureSettingKey()` tạo trước
   * rồi xoá trong `finally` để không để lại rác.
   */
  async function withSettingKey<T>(
    key: 'general' | 'auth' | 'clinical',
    patch: Partial<typeof rateLimitSettings.$inferInsert>,
    run: () => Promise<T>,
  ): Promise<T> {
    const db = await getDb();

    // Tự tạo row nếu thiếu, và đánh dấu để dọn sau.
    await ensureSettingKey(key);
    const seededByTest = await db
      .select({ id: rateLimitSettings.id })
      .top(1)
      .from(rateLimitSettings)
      .where(and(eq(rateLimitSettings.settingKey, key), eq(rateLimitSettings.id, `rls-${key}`)));
    const isTestRow = seededByTest.length > 0;

    // Lưu trạng thái gốc để khôi phục.
    const original = await db
      .select({
        id: rateLimitSettings.id,
        isEnabled: rateLimitSettings.isEnabled,
        reason: rateLimitSettings.reason,
        changedBy: rateLimitSettings.changedBy,
        expiresAt: rateLimitSettings.expiresAt,
        deletedAt: rateLimitSettings.deletedAt,
      })
      .top(1)
      .from(rateLimitSettings)
      .where(eq(rateLimitSettings.settingKey, key));

    const before = original[0];
    if (!before) throw new Error(`Could not create row for setting_key='${key}'`);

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
          isEnabled: before.isEnabled,
          reason: before.reason,
          changedBy: before.changedBy,
          expiresAt: before.expiresAt,
          deletedAt: before.deletedAt,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(rateLimitSettings.settingKey, key));

      // Row do test tự tạo thì xoá hẳn để không để lại rác trong DB dev.
      if (isTestRow) {
        await db.delete(rateLimitSettings).where(eq(rateLimitSettings.id, `rls-${key}`));
      }
    }
  }

  it('rate_limit_settings: loadKeyFromDb đọc đúng + quy đổi expires_at', async () => {
    if (!dbOk) return;

    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();

    const state = await withSettingKey(
      'general',
      {
        isEnabled: true,
        reason: 'integration test',
        changedBy: 'u-test',
        expiresAt,
        deletedAt: null,
      },
      async () => {
        const db = await getDb();
        return loadKeyFromDb(db, 'general');
      },
    );

    expect(state).not.toBeNull();
    expect(state?.isEnabled).toBe(true);
    // `expires_at` là `datetime2(0)` → MSSQL chỉ giữ độ chính xác tới **giây**,
    // nên giá trị đọc về bị làm tròn (±1s) so với giá trị ta ghi.
    // `RateLimitHotState.expiresAt` phải là **epoch ms** (number), không phải
    // chuỗi ISO — assert theo đơn vị epoch ms đúng với ±1s.
    const TOLERANCE_MS = 1_000;
    expect(state?.expiresAt).toBeGreaterThan(Date.now() - TOLERANCE_MS);
    expect(state?.expiresAt).toBeLessThanOrEqual(Date.now() + 3_600_000 + TOLERANCE_MS);
  });

  it('rate_limit_settings: row đã soft-delete không được đọc', async () => {
    if (!dbOk) return;

    const state = await withSettingKey(
      'auth',
      {
        isEnabled: true,
        reason: 'will be soft-deleted',
        changedBy: 'u-test',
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

    const rows = await db.select().from(auditLogs).where(eq(auditLogs.entityId, entityId));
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

  // ─────────────────────────────────────────────────────────────────────
  // handout-catalog (module "lá" cuối cùng của Pha 2)
  // ─────────────────────────────────────────────────────────────────────

  /**
   * `handout-catalog` là module **cuối cùng** của Pha 2.
   *
   * Điểm khó nhất khi chuyển từ TypeORM sang Drizzle KHÔNG phải lệnh SQL
   * mà là **3 hành vi ẩn** của TypeORM mà QueryBuilder đã lo sẵn:
   *
   | Hành vi TypeORM | QueryBuilder tự làm | Drizzle phải tự viết |
   * |---|---|---|
   * | Soft delete | `@DeleteDateColumn` tự thêm `deleted_at IS NULL` vào mọi query | phải tự `isNull(...)` |
   * | `simple-json` | tự `JSON.stringify` / `JSON.parse` cột `ntext` | phải tự serialize/parse |
   * | `.save()` partial | chỉ set field được patch | phải tự chọn field nào set |
   *
   * Test dưới verify cả 3 để chắc migrate không đổi hành vi.
   */
  describe('handout-catalog', () => {
    /** Xoá sạch row test trước mỗi test + sau khi xong. */
    async function cleanupHandoutRows(db: Awaited<ReturnType<typeof getDb>>): Promise<void> {
      await db.delete(handoutDefinitions).where(like(handoutDefinitions.id, 'hd-test-%'));
    }

    const OWNER = 'u-owner-test';
    const OTHER = 'u-other-test';

    it('createPersonal: ghi đúng field + scope=personal + version=1', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanupHandoutRows(db);

      try {
        const service = new HandoutCatalogService(db);
        const created = await service.createPersonal(OWNER, {
          title: 'Handout test',
          duration: '10 phút',
          description: 'mô tả',
          fields: [
            { id: 'mood', label: 'Tâm trạng?', type: 'select', options: ['vui', 'buồn'] },
            { id: 'note', label: 'Ghi chú', type: 'textarea', required: false },
          ],
        });

        expect(created.id).toMatch(/^hd-/);
        expect(created.scope).toBe('personal');
        expect(created.createdById).toBe(OWNER);
        expect(created.version).toBe(1);
        expect(created.category).toBe('general');
        expect(created.duration).toBe('10 phút');

        // `fields` là `ntext` → phải round-trip JSON **qua DB**, không chỉ
        // qua memory. Đọc lại bằng raw Drizzle để chắc serialize đúng.
        const raw = await db
          .select()
          .top(1)
          .from(handoutDefinitions)
          .where(eq(handoutDefinitions.id, created.id));
        expect(typeof raw[0]?.fields).toBe('string');
        expect(JSON.parse(raw[0]?.fields ?? 'null')).toEqual([
          { id: 'mood', label: 'Tâm trạng?', type: 'select', options: ['vui', 'buồn'] },
          { id: 'note', label: 'Ghi chú', type: 'textarea', required: false },
        ]);
      } finally {
        await cleanupHandoutRows(db);
      }
    });

    it('file đính kèm: round-trip 5 cột file_* qua DB và service trả đủ', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanupHandoutRows(db);
      const now = new Date().toISOString();

      try {
        await db.insert(handoutDefinitions).values({
          id: 'hd-test-file',
          title: 'Có file',
          scope: 'global',
          version: 1,
          fileUrl: 'https://res.cloudinary.com/demo/raw/upload/handout.pdf',
          filePublicId: 'handouts/handout',
          fileName: 'Bai tap ABC.pdf',
          fileSize: 12345,
          fileMime: 'application/pdf',
          createdAt: now,
          updatedAt: now,
        });
        await db.insert(handoutDefinitions).values({
          id: 'hd-test-nofile',
          title: 'Không file',
          scope: 'global',
          version: 1,
          createdAt: now,
          updatedAt: now,
        });

        const service = new HandoutCatalogService(db);
        const withFile = await service.getByIdForCounselor('hd-test-file', OWNER);
        expect(withFile.fileUrl).toBe('https://res.cloudinary.com/demo/raw/upload/handout.pdf');
        expect(withFile.fileName).toBe('Bai tap ABC.pdf');
        expect(withFile.fileSize).toBe(12345);
        expect(withFile.fileMime).toBe('application/pdf');

        // Row cũ (trước migration) không có file → các cột là NULL, không crash.
        const withoutFile = await service.getByIdForCounselor('hd-test-nofile', OWNER);
        expect(withoutFile.fileUrl).toBeNull();
        expect(withoutFile.fileName).toBeNull();
        expect(withoutFile.fileSize).toBeNull();
      } finally {
        await cleanupHandoutRows(db);
      }
    });

    /**
     * Core của business rule: counselor **không** thấy handout personal
     * của counselor khác, nhưng thấy mọi row `global`.
     *
     * Đây là chỗ dễ sai nhất khi migrate: nếu quên `isNull(deleted_at)` thì
     * row đã soft-delete lọt vào list → vi phạm cả 2 rule.
     */
    it('listForCounselor: lọc đúng global / personal của mình / bỏ row đã xoá', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanupHandoutRows(db);
      const now = new Date().toISOString();

      try {
        // Seed thủ công 4 tình huống (không qua service để kiểm soát chính xác).
        await db.insert(handoutDefinitions).values([
          {
            id: 'hd-test-global',
            title: 'Global',
            scope: 'global',
            createdById: null,
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'hd-test-own',
            title: 'Personal của tôi',
            scope: 'personal',
            createdById: OWNER,
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'hd-test-other',
            title: 'Personal của người khác',
            scope: 'personal',
            createdById: OTHER,
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'hd-test-deleted',
            title: 'Đã xoá mềm',
            scope: 'personal',
            createdById: OWNER,
            version: 1,
            deletedAt: now,
            createdAt: now,
            updatedAt: now,
          },
        ]);

        const service = new HandoutCatalogService(db);
        const rows = await service.listForCounselor(OWNER);
        const ids = rows.map((r) => r.id);

        // Thấy global + personal của mình.
        expect(ids).toContain('hd-test-global');
        expect(ids).toContain('hd-test-own');
        // KHÔNG thấy personal của counselor khác (privacy).
        expect(ids).not.toContain('hd-test-other');
        // KHÔNG thấy row đã soft-delete.
        expect(ids).not.toContain('hd-test-deleted');

        /**
         * CHỈ đếm row test, KHÔNG assert tổng số row.
         *
         * DB dev đã seed sẵn nhiều handout `global` (fixtures `handouts.json`)
         * → mọi row đều hợp lệ với quyền của counselor, nên `toHaveLength(2)`
         * sẽ fail vì lý do không liên quan. Assert trên tập row có tiền tố
         * `hd-test-` là đủ để chứng minh đúng cả 4 quy tắc lọc.
         */
        const testRows = rows.filter((r) => r.id.startsWith('hd-test-'));
        expect(testRows).toHaveLength(2);
        // Và thứ tự sort vẫn đúng: `global` đứng trước `personal`.
        expect(testRows.map((r) => r.scope)).toEqual(['global', 'personal']);
      } finally {
        await cleanupHandoutRows(db);
      }
    });

    it('getByIdForCounselor: chặn đọc personal của counselor khác (403)', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanupHandoutRows(db);
      const now = new Date().toISOString();

      try {
        await db.insert(handoutDefinitions).values({
          id: 'hd-test-private',
          title: 'Riêng tư',
          scope: 'personal',
          createdById: OTHER,
          version: 1,
          createdAt: now,
          updatedAt: now,
        });

        const service = new HandoutCatalogService(db);

        // Counselor khác → forbidden.
        await expect(service.getByIdForCounselor('hd-test-private', OWNER)).rejects.toMatchObject({
          status: 403,
        });
        // Chính chủ → đọc được.
        const own = await service.getByIdForCounselor('hd-test-private', OTHER);
        expect(own.id).toBe('hd-test-private');
      } finally {
        await cleanupHandoutRows(db);
      }
    });

    /**
     * `updateForCounselor` chỉ set field **có trong patch** — đây là khác
     * biệt dễ bỏ sót nhất: nếu dùng `sql\`json_set\`` sai hoặc set toàn bộ
     * object, patch một field sẽ xoá mất các field khác.
     */
    it('updateForCounselor: patch partial giữ nguyên field không nhắc tới + version tăng', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanupHandoutRows(db);

      try {
        const service = new HandoutCatalogService(db);
        const created = await service.createPersonal(OWNER, {
          title: 'Tên gốc',
          category: 'general',
          duration: '20 phút',
          description: 'mô tả gốc',
          fields: [{ id: 'a', label: 'A', type: 'text' }],
        });

        // Chỉ patch `title` — không đụng category/duration/description/fields.
        const updated = await service.updateForCounselor(
          created.id,
          OWNER,
          { title: 'Tên mới' },
          'therapist',
        );
        expect(updated.title).toBe('Tên mới');
        expect(updated.version).toBe(2); // mỗi PUT tăng 1
        // Các field khác giữ nguyên.
        expect(updated.category).toBe('general');
        expect(updated.duration).toBe('20 phút');
        expect(updated.description).toBe('mô tả gốc');
        expect(updated.fields).toEqual([{ id: 'a', label: 'A', type: 'text' }]);
      } finally {
        await cleanupHandoutRows(db);
      }
    });

    it('updateForCounselor: counselor không sửa được handout global (403)', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanupHandoutRows(db);
      const now = new Date().toISOString();

      try {
        await db.insert(handoutDefinitions).values({
          id: 'hd-test-global2',
          title: 'Global template',
          scope: 'global',
          createdById: null,
          version: 1,
          createdAt: now,
          updatedAt: now,
        });

        const service = new HandoutCatalogService(db);

        // Counselor → forbidden.
        await expect(
          service.updateForCounselor('hd-test-global2', OWNER, { title: 'x' }, 'therapist'),
        ).rejects.toMatchObject({ status: 403 });
        // Admin → được phép.
        const byAdmin = await service.updateForCounselor(
          'hd-test-global2',
          OWNER,
          { title: 'Admin đã sửa' },
          'admin',
        );
        expect(byAdmin.title).toBe('Admin đã sửa');
        expect(byAdmin.version).toBe(2);
      } finally {
        await cleanupHandoutRows(db);
      }
    });

    it('softDeleteForCounselor: set deleted_at, và row biến mất khỏi list', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanupHandoutRows(db);

      try {
        const service = new HandoutCatalogService(db);
        const created = await service.createPersonal(OWNER, { title: 'Sẽ xoá' });

        expect((await service.listForCounselor(OWNER)).map((r) => r.id)).toContain(created.id);

        await service.softDeleteForCounselor(created.id, OWNER, 'therapist');

        // Row vẫn tồn tại trong DB nhưng đã soft-delete.
        const raw = await db
          .select()
          .top(1)
          .from(handoutDefinitions)
          .where(eq(handoutDefinitions.id, created.id));
        expect(raw[0]?.deletedAt).not.toBeNull();

        // Và không còn lọt vào list.
        expect((await service.listForCounselor(OWNER)).map((r) => r.id)).not.toContain(created.id);
      } finally {
        await cleanupHandoutRows(db);
      }
    });

    it('validateFields: chặn field lỗi shape / type sai / id trùng', async () => {
      if (!dbOk) return;
      const db = await getDb();
      await cleanupHandoutRows(db);

      try {
        const service = new HandoutCatalogService(db);

        // Type không hợp lệ.
        await expect(
          service.createPersonal(OWNER, {
            title: 'x',
            fields: [{ id: 'a', label: 'A', type: 'bogus' as never }],
          }),
        ).rejects.toMatchObject({ status: 422 });

        // id trùng.
        await expect(
          service.createPersonal(OWNER, {
            title: 'x',
            fields: [
              { id: 'dup', label: 'A', type: 'text' },
              { id: 'dup', label: 'B', type: 'text' },
            ],
          }),
        ).rejects.toMatchObject({ status: 422 });

        // label rỗng.
        await expect(
          service.createPersonal(OWNER, {
            title: 'x',
            fields: [{ id: 'a', label: '', type: 'text' }],
          }),
        ).rejects.toMatchObject({ status: 422 });
      } finally {
        await cleanupHandoutRows(db);
      }
    });
  });
});
