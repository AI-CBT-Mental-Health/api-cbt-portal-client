/**
 * Integration test — xoá hàng loạt nội dung (`POST /content-admin/:path/bulk-delete`).
 *
 * Bao phủ những điều kiện mà FE cần tin cậy:
 *
 * 1. Route `/:path/bulk-delete` được match đúng (không bị route `/:path/:id`
 *    bắt mất với `:id = "bulk-delete"` — lỗi kinh điển của Express khi đăng
 *    ký sai thứ tự).
 * 2. Xoá là **soft delete**: row vẫn còn trong DB, `deleted_at` được set.
 * 3. **Một** audit record cho cả batch, `entity_id = "bulk:<count>"`, danh sách
 *    id đầy đủ nằm trong `metadata`.
 * 4. Schema chặn `ids` rỗng (`IN ()` là SQL invalid) và chặn field lạ
 *    (mass-assignment).
 * 5. Id đã bị xoá trước đó bị bỏ qua (idempotent), không lỗi.
 *
 * Test chạy thật qua HTTP (supertest + cookie jar + CSRF double-submit).
 *
 * Chạy: npx vitest run --project integration tests/integration/contentBulkDelete.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, isNull, like } from 'drizzle-orm';
import request from 'supertest';

import { ensureDatabase, closeDatabase, buildApp, PREFIX } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { auditLogs, faq, users } from '../../src/database/drizzle/schema.js';
import { hashPassword } from '../../src/modules/auth/application/password.js';

const ADMIN_EMAIL = 'bulk-delete-admin-test@cbt.local';
const ADMIN_PASSWORD = 'MatKhau@123';
const ADMIN_ID = 'u-bulk-delete-admin-test';

/** Id row test — tiền tố riêng để cleanup chắc chắn. */
const TEST_PREFIX = 'bulk-test-';

describe('Xoá hàng loạt nội dung — POST /content-admin/:path/bulk-delete', () => {
  let app: ReturnType<typeof buildApp>;
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
    if (!dbOk) return;
    app = buildApp();
  });

  afterAll(async () => {
    if (dbOk) await cleanupAll();
    await closeDatabase();
  });

  async function cleanupAll(): Promise<void> {
    const db = await getDb();
    await db.delete(faq).where(like(faq.id, `${TEST_PREFIX}%`));
    await db.delete(auditLogs).where(like(auditLogs.id, `${TEST_PREFIX}%`));
    await db.delete(users).where(eq(users.id, ADMIN_ID));
  }

  async function seedAdmin(): Promise<void> {
    const db = await getDb();
    await db.delete(users).where(eq(users.id, ADMIN_ID));
    const now = new Date().toISOString();
    await db.insert(users).values({
      id: ADMIN_ID,
      email: ADMIN_EMAIL,
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      fullName: 'Bulk Delete Admin Test',
      nickname: 'Test 1',
      uniqueCode: '@bulk-delete-adm-1x',
      role: 'admin',
      status: 'active',
      failedLoginAttempts: 0,
      createdAt: now,
      updatedAt: now,
    } as never);
  }

  async function loginAgent(): Promise<ReturnType<typeof request.agent>> {
    const agent = request.agent(app);
    const login = await agent
      .post(`${PREFIX}/auth/login`)
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(login.status).toBe(200);

    const csrf = await agent.get(`${PREFIX}/auth/csrf`);
    expect(csrf.status).toBe(200);
    agent.set('x-csrf-token', csrf.body.csrfToken as string);
    return agent;
  }

  /** Tạo N FAQ test trong DB, trả về danh sách id. */
  async function seedFaqs(count: number): Promise<string[]> {
    const db = await getDb();
    const now = new Date().toISOString();
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const id = `${TEST_PREFIX}faq-${i}`;
      ids.push(id);
      await db.insert(faq).values({
        id,
        question: `Câu hỏi test ${i}`,
        answer: `Câu trả lời test ${i}`,
        position: i,
        createdAt: now,
        updatedAt: now,
      } as never);
    }
    return ids;
  }

  /** Đọc trạng thái soft-delete của các FAQ còn sống. */
  async function liveFaqIds(ids: string[]): Promise<string[]> {
    const db = await getDb();
    const rows = await db
      .select({ id: faq.id })
      .from(faq)
      .where(and(isNull(faq.deletedAt), like(faq.id, `${TEST_PREFIX}%`)));
    const live = new Set(rows.map((r) => r.id));
    return ids.filter((id) => live.has(id));
  }

  it('MSSQL container sẵn sàng (bắt buộc cho các test còn lại)', () => {
    expect(dbOk).toBe(true);
  });

  it('bulk-delete xoá mềm toàn bộ id trong 1 request, ghi 1 audit record', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const ids = await seedFaqs(3);
    expect(await liveFaqIds(ids)).toHaveLength(3);

    const res = await agent.post(`${PREFIX}/content-admin/faq/bulk-delete`).send({ ids });
    expect(res.status).toBe(204);

    // Cả 3 row đều bị soft-delete.
    expect(await liveFaqIds(ids)).toHaveLength(0);

    const db = await getDb();
    const rows = await db
      .select()
      .from(faq)
      .where(like(faq.id, `${TEST_PREFIX}%`));
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.deletedAt).toBeTruthy();
    }

    // Một audit record cho cả batch, entity_id = "bulk:<count>".
    const audits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, 'delete'),
          eq(auditLogs.entity, 'faq'),
          eq(auditLogs.entityId, `bulk:${ids.length}`),
        ),
      );
    expect(audits.length).toBeGreaterThanOrEqual(1);

    const audit = audits[audits.length - 1]!;
    const metadata =
      typeof audit.metadata === 'string' ? JSON.parse(audit.metadata) : audit.metadata;
    expect(metadata.ids).toHaveLength(ids.length);
    expect(metadata.count).toBe(ids.length);
  });

  it('ids rỗng bị chặn (IN () là SQL invalid)', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const res = await agent.post(`${PREFIX}/content-admin/faq/bulk-delete`).send({ ids: [] });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it('field lạ bị chặn (mass-assignment)', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const res = await agent
      .post(`${PREFIX}/content-admin/faq/bulk-delete`)
      .send({ ids: ['x'], deletedAt: null });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it('id đã bị xoá trước đó bị bỏ qua, không lỗi (idempotent)', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const ids = await seedFaqs(2);
    await agent.post(`${PREFIX}/content-admin/faq/bulk-delete`).send({ ids: [ids[0]] });

    const res = await agent
      .post(`${PREFIX}/content-admin/faq/bulk-delete`)
      .send({ ids: [ids[0], ids[1]] });
    expect(res.status).toBe(204);
    expect(await liveFaqIds(ids)).toHaveLength(0);
  });

  it('yêu cầu chưa đăng nhập bị từ chối', async () => {
    if (!dbOk) return;
    const res = await request(app)
      .post(`${PREFIX}/content-admin/faq/bulk-delete`)
      .send({ ids: ['x'] });
    // 403 hoặc 401 — CSRF middleware chạy trước `requireAuth` nên request
    // thiếu token bị chặn ở lớp CSRF trước khi tới kiểm tra session.
    expect([401, 403]).toContain(res.status);
  });

  /**
   * Path ghi có dấu gạch ngang phải tồn tại.
   *
   * Tên bảng trong DB dùng gạch dưới (`platform_stats`, `how_it_works`,
   * `crisis_resources`) còn public read dùng gạch ngang (`/stats`,
   * `/how-it-works`, `/crisis-resources`). FE ghi qua path gạch ngang → BE
   * phải đăng ký route ghi theo đúng path đó, nếu không các trang này không
   * lưu/xoá được (404).
   */
  it.each([
    { path: 'stats', table: 'platform_stats' },
    { path: 'how-it-works', table: 'how_it_works' },
    { path: 'crisis-resources', table: 'crisis_resources' },
  ])('route ghi /$path tồn tại (bảng $table)', async ({ path }) => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    // bulk-delete với `ids` rỗng bị schema chặn (422 — validation error) —
    // nhưng **đã tới được handler** (không phải 404 route-not-found). Đủ để
    // chứng minh route tồn tại đúng path.
    const res = await agent.post(`${PREFIX}/content-admin/${path}/bulk-delete`).send({ ids: [] });
    expect(res.status).not.toBe(404);
    expect(res.status).toBe(422);
  });
});
