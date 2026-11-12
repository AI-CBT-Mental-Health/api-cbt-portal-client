/**
 * Integration test — CRUD khoá học landing (`/content-admin/courses`).
 *
 * Phase E gộp bảng `courses` marketing vào `treatment_curricula`
 * (`is_listing = 1`). Write path mới phải:
 *
 * 1. Tạo/sửa/xoá được khoá học landing (trước đó mọi request → 404).
 * 2. **Không** cho client ghi đè `scope` / `isListing`.
 * 3. **Không** cho admin marketing sửa/xoá curriculum lâm sàng (`is_listing = 0`)
 *    — trả 404 chứ không phải 403.
 * 4. Xoá là soft delete (row còn trong DB, `deleted_at` set).
 * 5. Khoá học đã soft-delete không còn hiện trên `GET /courses` (landing).
 *
 * Test chạy thật qua HTTP (supertest + cookie jar + CSRF double-submit) vì
 * đây là lớp hỏng đúng ở HTTP layer (route không tồn tại), không phải ở
 * service layer.
 *
 * Chạy: npx vitest run --project integration tests/integration/coursesMarketing.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, isNull, like } from 'drizzle-orm';
import request from 'supertest';

import { ensureDatabase, closeDatabase, buildApp, PREFIX } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { treatmentCurricula, users } from '../../src/database/drizzle/schema.js';
import { hashPassword } from '../../src/modules/auth/application/password.js';

const ADMIN_EMAIL = 'courses-admin-test@cbt.local';
const ADMIN_PASSWORD = 'MatKhau@123';
const ADMIN_ID = 'u-courses-admin-test';

/** Id row test — tiền tố riêng để cleanup chắc chắn. */
const TEST_PREFIX = 'lst-test-';

describe('Khoá học landing — CRUD admin (treatment_curricula.is_listing = 1)', () => {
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
    await db.delete(treatmentCurricula).where(like(treatmentCurricula.id, `${TEST_PREFIX}%`));
    await db.delete(users).where(eq(users.id, ADMIN_ID));
  }

  /** Seed admin riêng cho test (không đụng user seed sẵn có). */
  async function seedAdmin(): Promise<void> {
    const db = await getDb();
    await db.delete(users).where(eq(users.id, ADMIN_ID));
    const now = new Date().toISOString();
    await db.insert(users).values({
      id: ADMIN_ID,
      email: ADMIN_EMAIL,
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      fullName: 'Courses Admin Test',

      nickname: 'Test 1',

      uniqueCode: '@courses-admin-te-1x',
      role: 'admin',
      status: 'active',
      failedLoginAttempts: 0,
      createdAt: now,
      updatedAt: now,
    } as never);
  }

  /**
   * Đăng nhập + lấy CSRF token.
   *
   * CSRF dùng signed double-submit: token gắn với **access cookie** làm
   * session identifier → phải login trước rồi mới gọi `/auth/csrf`.
   */
  /**
   * `request.agent(app)` trả `TestAgent` (superagent agent) — không có export
   * tên trong namespace `supertest`, nên suy ra type từ chính hàm.
   */
  async function loginAgent(): Promise<ReturnType<typeof request.agent>> {
    const agent = request.agent(app);
    const login = await agent
      .post(`${PREFIX}/auth/login`)
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(login.status).toBe(200);

    const csrf = await agent.get(`${PREFIX}/auth/csrf`);
    expect(csrf.status).toBe(200);
    const token = csrf.body.csrfToken as string;
    expect(token).toBeTruthy();

    // Gắn header CSRF cho mọi request đổi state của agent.
    agent.set('x-csrf-token', token);
    return agent;
  }

  it('MSSQL container sẵn sàng (bắt buộc cho các test còn lại)', () => {
    expect(dbOk).toBe(true);
  });

  it('POST tạo khoá học landing → 201, ghi đúng cột, is_listing = 1', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const res = await agent.post(`${PREFIX}/content-admin/courses`).send({
      title: 'CBT Trầm cảm (test)',
      subtitle: 'Chương trình 8 tuần',
      description: 'Mô tả ngắn',
      price: 1_200_000,
      priceLabel: '1.200.000đ',
      category: 'Trầm cảm',
      level: 'Cơ bản',
      duration: '8 tuần',
      sessions: 8,
      outcomes: ['Hiểu CBT', 'Áp dụng kỹ thuật'],
      certificate: true,
      featured: true,
    });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeTruthy();

    const db = await getDb();
    const rows = await db
      .select()
      .from(treatmentCurricula)
      .where(eq(treatmentCurricula.id, res.body.id as string));
    expect(rows).toHaveLength(1);

    const row = rows[0]!;
    // Server quyết định 2 field này.
    expect(row.isListing).toBe(true);
    expect(row.scope).toBe('global');
    // Mapping tên cột.
    expect(row.summary).toBe('Mô tả ngắn');
    expect(row.durationLabel).toBe('8 tuần');
    expect(row.sessionCount).toBe(8);
    expect(row.price).toBe(1_200_000);
    expect(row.certificate).toBe(true);
    expect(row.featured).toBe(true);
    // `outcomes` lưu dạng JSON string trong DB.
    expect(row.outcomes).toBe('["Hiểu CBT","Áp dụng kỹ thuật"]');
  });

  it('POST gửi thêm `scope`/`isListing` → 422 (mass-assignment bị chặn)', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const res = await agent
      .post(`${PREFIX}/content-admin/courses`)
      .send({ title: 'X', isListing: false, scope: 'personal' });

    expect(res.status).toBe(422);
  });

  it('PUT sửa khoá học landing → giữ nguyên is_listing/scope, partial không ghi đè field khác', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const created = await agent.post(`${PREFIX}/content-admin/courses`).send({
      title: 'Khoá cũ',
      price: 500,
      featured: true,
      certificate: true,
      outcomes: ['a'],
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const updated = await agent
      .put(`${PREFIX}/content-admin/courses/${id}`)
      .send({ title: 'Khoá mới' });
    expect(updated.status).toBe(200);

    const db = await getDb();
    const rows = await db.select().from(treatmentCurricula).where(eq(treatmentCurricula.id, id));
    const row = rows[0]!;
    expect(row.title).toBe('Khoá mới');
    expect(row.isListing).toBe(true);
    expect(row.scope).toBe('global');
    // Field không được nhắc tới → giữ nguyên.
    expect(row.price).toBe(500);
    expect(row.featured).toBe(true);
    expect(row.certificate).toBe(true);
    expect(row.outcomes).toBe('["a"]');
  });

  it('PUT trả `outcomes` dạng array (FE prefill form cần Array.isArray)', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const created = await agent
      .post(`${PREFIX}/content-admin/courses`)
      .send({ title: 'Khoá', outcomes: ['x', 'y'] });
    const id = created.body.id as string;

    const updated = await agent
      .put(`${PREFIX}/content-admin/courses/${id}`)
      .send({ title: 'Khoá 2' });
    expect(updated.status).toBe(200);
    expect(Array.isArray(updated.body.outcomes)).toBe(true);
    expect(updated.body.outcomes).toEqual(['x', 'y']);
  });

  it('PUT với id của curriculum lâm sàng (is_listing = 0) → 404, không sửa được', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const db = await getDb();
    const now = new Date().toISOString();
    const clinicalId = `${TEST_PREFIX}clinical-1`;
    await db.insert(treatmentCurricula).values({
      id: clinicalId,
      title: 'Curriculum lâm sàng (test)',
      sessionCount: 1,
      sessionDurationMin: 50,
      format: 'video',
      minSeverity: 'mild',
      maxSeverity: 'severe',
      scope: 'global',
      isListing: false,
      price: 0,
      certificate: false,
      featured: false,
      targetSpecialty: JSON.stringify([]),
      populationSuitability: JSON.stringify([]),
      techniques: JSON.stringify([]),
      createdAt: now,
      updatedAt: now,
    } as never);

    const res = await agent
      .put(`${PREFIX}/content-admin/courses/${clinicalId}`)
      .send({ title: 'Cố sửa' });
    expect(res.status).toBe(404);

    const rows = await db
      .select()
      .from(treatmentCurricula)
      .where(eq(treatmentCurricula.id, clinicalId));
    expect(rows[0]!.title).toBe('Curriculum lâm sàng (test)');
    expect(rows[0]!.isListing).toBe(false);
  });

  it('DELETE → soft delete: row còn trong DB, `deleted_at` set, landing không còn hiện', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const created = await agent.post(`${PREFIX}/content-admin/courses`).send({ title: 'Sẽ xoá' });
    const id = created.body.id as string;

    const del = await agent.delete(`${PREFIX}/content-admin/courses/${id}`);
    expect(del.status).toBe(204);

    const db = await getDb();
    const rows = await db.select().from(treatmentCurricula).where(eq(treatmentCurricula.id, id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.deletedAt).not.toBeNull();

    // Landing public không trả khoá đã xoá.
    const publicRes = await request(app).get(`${PREFIX}/courses`);
    expect(publicRes.status).toBe(200);
    const ids = (publicRes.body.courses as Array<{ id: string }>).map((c) => c.id);
    expect(ids).not.toContain(id);
  });

  it('DELETE với id curriculum lâm sàng → 404, không xoá', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const db = await getDb();
    const now = new Date().toISOString();
    const clinicalId = `${TEST_PREFIX}clinical-del`;
    await db.insert(treatmentCurricula).values({
      id: clinicalId,
      title: 'Curriculum lâm sàng (test)',
      sessionCount: 1,
      sessionDurationMin: 50,
      format: 'video',
      minSeverity: 'mild',
      maxSeverity: 'severe',
      scope: 'global',
      isListing: false,
      price: 0,
      certificate: false,
      featured: false,
      targetSpecialty: JSON.stringify([]),
      populationSuitability: JSON.stringify([]),
      techniques: JSON.stringify([]),
      createdAt: now,
      updatedAt: now,
    } as never);

    const res = await agent.delete(`${PREFIX}/content-admin/courses/${clinicalId}`);
    expect(res.status).toBe(404);

    const rows = await db
      .select()
      .from(treatmentCurricula)
      .where(and(eq(treatmentCurricula.id, clinicalId), isNull(treatmentCurricula.deletedAt)));
    expect(rows).toHaveLength(1);
  });

  it('PUT với id không tồn tại → 404', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const res = await agent
      .put(`${PREFIX}/content-admin/courses/${TEST_PREFIX}khong-ton-tai`)
      .send({
        title: 'X',
      });
    expect(res.status).toBe(404);
  });

  it('POST /bulk-delete → soft delete nhiều khoá học trong 1 request', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const ids: string[] = [];
    for (const title of ['A', 'B', 'C']) {
      const created = await agent.post(`${PREFIX}/content-admin/courses`).send({ title });
      expect(created.status).toBe(201);
      ids.push(created.body.id as string);
    }

    const res = await agent.post(`${PREFIX}/content-admin/courses/bulk-delete`).send({ ids });
    expect(res.status).toBe(204);

    const db = await getDb();
    const rows = await db
      .select()
      .from(treatmentCurricula)
      .where(and(inArray(treatmentCurricula.id, ids), isNull(treatmentCurricula.deletedAt)));
    expect(rows).toHaveLength(0);

    // Row vẫn còn trong DB, chỉ `deleted_at` được set.
    const all = await db
      .select()
      .from(treatmentCurricula)
      .where(inArray(treatmentCurricula.id, ids));
    expect(all).toHaveLength(3);
    for (const row of all) {
      expect(row.deletedAt).not.toBeNull();
    }
  });

  it('POST /bulk-delete với ids rỗng → 422 (không phải 404)', async () => {
    if (!dbOk) return;
    await cleanupAll();
    await seedAdmin();
    const agent = await loginAgent();

    const res = await agent.post(`${PREFIX}/content-admin/courses/bulk-delete`).send({ ids: [] });
    expect(res.status).toBe(422);
  });

  it('Không đăng nhập → 401 cho mọi endpoint ghi', async () => {
    if (!dbOk) return;
    // CSRF guard chạy TRƯỚC `requireAuth` → anonymous thiếu CSRF token sẽ bị
    // 403 chứ không phải 401. Muốn kiểm tra đúng tầng auth thì phải lấy CSRF
    // token hợp lệ cho phiên anonymous (session identifier rỗng) rồi gửi kèm.
    const anon = request.agent(app);
    const csrf = await anon.get(`${PREFIX}/auth/csrf`);
    expect(csrf.status).toBe(200);
    anon.set('x-csrf-token', csrf.body.csrfToken as string);

    const created = await anon.post(`${PREFIX}/content-admin/courses`).send({ title: 'X' });
    expect(created.status).toBe(401);
    const updated = await anon.put(`${PREFIX}/content-admin/courses/abc`).send({ title: 'X' });
    expect(updated.status).toBe(401);
    const deleted = await anon.delete(`${PREFIX}/content-admin/courses/abc`);
    expect(deleted.status).toBe(401);
  });
});
