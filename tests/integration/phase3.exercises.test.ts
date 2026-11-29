/**
 * Integration test cho `ExerciseService` (module `exercises`, Pha 3).
 *
 * Module này là module "lá" đầu tiên của Pha 3 → được chọn làm mẫu vì
 * đủ 4 tình huống TypeORM hay xử lý ngầm mà Drizzle bắt buộc phải viết tay:
 *
 * | Hành vi TypeORM | Bắt buộc viết tay khi migrate |
 * | --- | --- |
 * | `find({ where, take })` động | dựng `and(...)` theo điều kiện có thật |
 * | `simple-json` (`answer`) | `ntext` → serialize/parse + **giữ nguyên kiểu JSON cho client** |
 * | `save()` partial | lọc field được patch (chỉ `submit` dùng) |
 * | `@DeleteDateColumn` | `isNull(deleted_at)` tường minh |
 *
 * ## Vì sao assert `answer` là OBJECT chứ không phải string
 *
 * Đây là **hợp đồng API** với FE, không phải chi tiết implementation.
 * Bản TypeORM dùng `simple-json` nên `res.json(exercise)` trả
 * `answer: { ... }`. Nếu migrate mà để nguyên JSON string, FE nhận được
 * `answer: "{\"mood\":\"good\"}"` → UI render sai. Test canh đúng điểm này.
 *
 * ## Dọn dẹp
 *
 * Mọi test dùng prefix id `ex-test-` và tự xoá trong `finally` nên chạy lặp
 * lại vẫn độc lập, không đụng dữ liệu `exercises` thật (seed `ex-001`...).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like, or } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import {
  curriculumSessions,
  exercises,
  treatmentCurricula,
} from '../../src/database/drizzle/schema.js';
import { ExerciseService } from '../../src/modules/exercises/application/ExerciseService.js';

describe('Pha 3 — exercises (Drizzle)', () => {
  it('persists and returns assignment reading materials independently of the client answer', async () => {
    expect(await ensureDatabase()).toBe(true);
    const db = await getDb();
    const service = new ExerciseService(db);
    const materials = [{ name: 'Guide.docx', url: 'https://example.org/guide.docx' }];
    const [client] = await db.select({ id: exercises.clientId }).top(1).from(exercises);
    expect(client).toBeDefined();
    const created = await service.create({
      clientId: client!.id,
      counselorId: null,
      title: 'Materials regression',
      materials,
    });
    try {
      expect(created.materials).toEqual(materials);
      expect((await service.getById(created.id))?.materials).toEqual(materials);
      expect(created.answer).toBeNull();
    } finally {
      await db.delete(exercises).where(eq(exercises.id, created.id));
    }
  });
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  /** Guard chống "skip âm thầm" (như `phase2.drizzle.test.ts`). */
  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  const CLIENT = 'u-ex-test-client';
  const OTHER_CLIENT = 'u-ex-test-other';
  const COUNSELOR = 'u-ex-test-counselor';

  /**
   * Xoá theo thứ tự: `exercises` → `curriculum_sessions` → `curriculum` → `users`.
   *
   * Thứ tự này bắt buộc vì `exercises.client_id`, `curriculum_sessions.curriculum_id`
   * đều là FK tới bảng cha (`NO ACTION` = không cho xoá khi còn con).
   *
   * ## Vì sao phải xoá theo `createdById` chứ không chỉ theo prefix id
   *
   * `service.create()` tự sinh id dạng `ex-<timestamp>-<rand>` (không có
   * prefix `ex-test-`) → `DELETE ... WHERE id LIKE 'ex-test-%'` **không bắt
   * được** row đó, và FK `FK_cb548...` chặn xoá `users` → fail dây chuyền.
   *
   * Ta xoá theo `counselor_id`/`client_id` thuộc user test là chắc ăn: mọi
   * row do `create()` sinh đều thuộc counselor/client test.
   */
  async function cleanup() {
    const db = await getDb();
    await db
      .delete(exercises)
      .where(
        or(
          like(exercises.id, 'ex-test-%'),
          eq(exercises.clientId, CLIENT),
          eq(exercises.clientId, OTHER_CLIENT),
          eq(exercises.counselorId, COUNSELOR),
        ),
      );
    await db.delete(curriculumSessions).where(eq(curriculumSessions.id, 'ex-test-session'));
    await db.delete(treatmentCurricula).where(eq(treatmentCurricula.id, 'ex-test-curriculum'));
    await db.execute(
      `DELETE FROM users WHERE id IN ('${CLIENT}', '${OTHER_CLIENT}', '${COUNSELOR}')`,
    );
  }

  /**
   * Seed 2 bài tập cho CLIENT (mỗi status 1 row) + 1 bài cho client khác,
   * để test lọc theo `clientId` và `status`.
   *
   * `clientId` có **foreign key** tới `users.id` (FK_cb548...) nên các id
   * test phải tồn tại thật trong `users` — ta tạo user tạm rồi xoá cùng
   * lúc dọn. Không thì insert sẽ fail vì vi phạm FK.
   */
  async function seedFixtures() {
    const db = await getDb();
    const now = new Date().toISOString();

    await db.insert(treatmentCurricula).values({
      id: 'ex-test-curriculum',
      title: 'Curriculum test',
      createdAt: now,
      updatedAt: now,
    });

    // User tạm — chỉ tồn tại trong lúc test.
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${CLIENT}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
        `VALUES ('${CLIENT}', GETDATE(), GETDATE(), 'ex-test-client@test.local', 'x', 'Ex Test Client', 'Test 1', CONCAT('@', REPLACE('${CLIENT}', '-', '')), 'client')`,
    );
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${OTHER_CLIENT}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
        `VALUES ('${OTHER_CLIENT}', GETDATE(), GETDATE(), 'ex-test-other@test.local', 'x', 'Ex Test Other', 'Test 2', CONCAT('@', REPLACE('${OTHER_CLIENT}', '-', '')), 'client')`,
    );
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${COUNSELOR}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
        `VALUES ('${COUNSELOR}', GETDATE(), GETDATE(), 'ex-test-counselor@test.local', 'x', 'Ex Test Counselor', 'Test 3', CONCAT('@', REPLACE('${COUNSELOR}', '-', '')), 'therapist')`,
    );

    await db.insert(curriculumSessions).values({
      id: 'ex-test-session',
      curriculumId: 'ex-test-curriculum',
      number: 7,
      title: 'Buổi 7',
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(exercises).values([
      {
        id: 'ex-test-assigned',
        clientId: CLIENT,
        title: 'Bài 1',
        status: 'assigned',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ex-test-submitted',
        clientId: CLIENT,
        title: 'Bài 2',
        status: 'submitted',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ex-test-other',
        clientId: OTHER_CLIENT,
        title: 'Bài của người khác',
        status: 'assigned',
        createdAt: now,
        updatedAt: now,
      },
    ]);
  }

  it('create: ghi đúng field, status=assigned, answer=null', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      const created = await service.create({
        clientId: CLIENT,
        counselorId: COUNSELOR,
        title: 'Bài tập mới',
        description: 'Mô tả',
        dueDate: null,
        sessionId: 'ex-test-session',
      });

      expect(created.id).toMatch(/^ex-/);
      expect(created.status).toBe('assigned');
      expect(created.answer).toBeNull();
      expect(created.gradeScore).toBeNull();
      expect(created.counselorId).toBe(COUNSELOR);
      expect(created.sessionId).toBe('ex-test-session');

      // `answer` phải serialize thành JSON string trong DB (ntext).
      const raw = await db.select().top(1).from(exercises).where(eq(exercises.id, created.id));
      expect(raw[0]?.answer).toBeNull();
    } finally {
      await cleanup();
    }
  });

  /**
   * `listForClient`: client chỉ thấy bài của chính mình.
   * Đây là rule **bảo mật** — sai là lộ bài của bệnh nhân khác.
   */
  it('listForClient: chỉ thấy bài của chính mình (không lộ bài người khác)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      const rows = await service.list({ clientId: CLIENT, status: undefined, limit: 100 });
      const ids = rows.map((r) => r.id);

      expect(ids).toContain('ex-test-assigned');
      expect(ids).toContain('ex-test-submitted');
      // KHÔNG thấy bài của client khác.
      expect(ids).not.toContain('ex-test-other');
    } finally {
      await cleanup();
    }
  });

  it('list: lọc theo status + giới hạn limit, enrich sessionNumber', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      // Lọc status.
      const submitted = await service.list({ clientId: CLIENT, status: 'submitted', limit: 100 });
      expect(submitted.map((r) => r.id)).toEqual(['ex-test-submitted']);

      // `limit` được áp dụng (MSSQL `.top()`).
      const limited = await service.list({ clientId: CLIENT, status: undefined, limit: 1 });
      expect(limited).toHaveLength(1);

      // `sessionNumber` được gắn từ `curriculum_sessions` (tránh N+1).
      const withSession = await service.getById('ex-test-assigned', CLIENT);
      // Row `ex-test-assigned` không có sessionId → null.
      expect(withSession?.sessionNumber ?? null).toBeNull();
    } finally {
      await cleanup();
    }
  });

  /**
   * `submit`: round-trip `answer` qua DB phải cho lại **object** (không phải
   * JSON string) — đây là hợp đồng với FE.
   */
  it('submit: answer round-trip qua ntext, trả lại object cho client', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      const answer = { mood: 'good', note: 'ngày tốt', count: 3, nested: { a: [1, 2] } };
      const submitted = await service.submit('ex-test-assigned', CLIENT, answer);

      expect(submitted.status).toBe('submitted');
      expect(submitted.submittedAt).not.toBeNull();
      // QUAN TRỌNG: là object, không phải string.
      expect(submitted.answer).toEqual(answer);
      expect(typeof submitted.answer).toBe('object');

      // Và DB thực sự lưu JSON string.
      const raw = await db
        .select()
        .top(1)
        .from(exercises)
        .where(eq(exercises.id, 'ex-test-assigned'));
      expect(typeof raw[0]?.answer).toBe('string');
      expect(JSON.parse(raw[0]?.answer ?? '{}')).toEqual(answer);
    } finally {
      await cleanup();
    }
  });

  it('submit: client không nộp được bài của người khác (403)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      await expect(service.submit('ex-test-other', CLIENT, { x: 1 })).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      await cleanup();
    }
  });

  it('grade: set score/feedback/status, giữ nguyên answer đã nộp', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      await service.submit('ex-test-assigned', CLIENT, { mood: 'good' });
      const graded = await service.grade('ex-test-assigned', {
        score: 85,
        feedback: 'Làm tốt',
        graderId: COUNSELOR,
      });

      expect(graded.status).toBe('graded');
      expect(graded.gradeScore).toBe(85);
      expect(graded.gradeFeedback).toBe('Làm tốt');
      expect(graded.gradedById).toBe(COUNSELOR);
      // Quan trọng: chấm điểm KHÔNG được xoá bài đã nộp.
      expect(graded.answer).toEqual({ mood: 'good' });
    } finally {
      await cleanup();
    }
  });
});
