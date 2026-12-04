/**
 * Integration test — sửa / xoá bài tập (homework) do tham vấn viên phụ trách.
 *
 * ## Phạm vi
 *
 * Bài tập nằm ở bảng `exercises` (domain `exercises`). Tham vấn viên được
 * sửa/xoá **bài mình giao** — tức `exercises.counselor_id = user.id`.
 *
 * ## Vì sao KHÔNG xoá vật lý
 *
 * Bài đã nộp có lịch sử ở `exercise_versions` + `exercises.answer` +
 * `exercises.grade_*`. Xoá vật lý sẽ mất dữ liệu lâm sàng và vi phạm
 * `FK` (`exercise_versions.exercise_id` → `exercises.id`). Ta dùng **soft
 * delete**: set `exercises.deleted_at` — cột này **đã có sẵn** trong schema
 * (`deletedAt`), nên **không cần migration**.
 *
 * Bài đã nộp vẫn giữ nguyên `answer` / `submitted_at` / `grade_*` / các
 * `exercise_versions` — lịch sử bảo toàn.
 *
 * ## Vì sao worksheet snapshot bị khoá
 *
 * `worksheet_snapshot` là **provenance**: bài nộp validate theo đúng schema
 * lúc giao. Nếu tham vấn viên đổi snapshot sau khi bệnh nhân đã nộp thì
 * bài nộp cũ không còn khớp schema → validate fail, bệnh nhân mất bài.
 * Vì vậy khi bài **đã nộp**, `worksheet_snapshot` bị khoá (409).
 *
 * ## Dọn dẹp
 *
 * Mọi test dùng prefix id `ex-hw-` và tự xoá trong `finally` nên chạy lặp
 * lại vẫn độc lập, không đụng dữ liệu `exercises` thật.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like, or } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { exercises, exerciseVersions } from '../../src/database/drizzle/schema.js';
import { ExerciseService } from '../../src/modules/exercises/application/ExerciseService.js';

const CLIENT = 'u-hw-test-client';
const OTHER_CLIENT = 'u-hw-test-other';
const COUNSELOR = 'u-hw-test-counselor';
const OTHER_COUNSELOR = 'u-hw-test-counselor-2';

describe('Homework edit/delete — exercises service', () => {
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  /** Guard chống "skip âm thầm" (như `phase3.exercises.test.ts`). */
  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  /**
   * Xoá theo thứ tự: `exercise_versions` → `exercises` → `users`.
   *
   * `exercise_versions.exercise_id` FK tới `exercises.id` nên phải xoá con
   * trước cha. `exercises.client_id` FK tới `users.id` → xoá `users` cuối.
   */
  async function cleanup() {
    const db = await getDb();
    await db
      .delete(exerciseVersions)
      .where(
        like(exerciseVersions.exerciseId, 'ex-hw-%'),
      );
    await db
      .delete(exercises)
      .where(
        or(
          like(exercises.id, 'ex-hw-%'),
          eq(exercises.clientId, CLIENT),
          eq(exercises.clientId, OTHER_CLIENT),
          eq(exercises.counselorId, COUNSELOR),
          eq(exercises.counselorId, OTHER_COUNSELOR),
        ),
      );
    await db.execute(
      `DELETE FROM users WHERE id IN ('${CLIENT}', '${OTHER_CLIENT}', '${COUNSELOR}', '${OTHER_COUNSELOR}')`,
    );
  }

  /**
   * Seed 4 user tạm + 3 bài tập.
   *
   * - `ex-hw-assigned` — bài thường của COUNSELOR, chưa nộp.
   * - `ex-hw-submitted` — bài của COUNSELOR **đã nộp** (có `answer` +
   *   `exercise_versions`) → dùng để kiểm tra lịch sử được giữ nguyên.
   * - `ex-hw-other` — bài của OTHER_COUNSELOR → COUNSELOR không được đụng.
   */
  async function seedFixtures() {
    const db = await getDb();
    const now = new Date().toISOString();

    const users = [
      { id: CLIENT, role: 'client', nick: 'HW Client' },
      { id: OTHER_CLIENT, role: 'client', nick: 'HW Other' },
      { id: COUNSELOR, role: 'therapist', nick: 'HW Counselor' },
      { id: OTHER_COUNSELOR, role: 'therapist', nick: 'HW Counselor 2' },
    ];
    for (const u of users) {
      await db.execute(
        `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${u.id}') ` +
          `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
          `VALUES ('${u.id}', GETDATE(), GETDATE(), '${u.id}@test.local', 'x', '${u.nick}', '${u.nick}', CONCAT('@', REPLACE('${u.id}', '-', '')), '${u.role}')`,
      );
    }

    await db.insert(exercises).values([
      {
        id: 'ex-hw-assigned',
        clientId: CLIENT,
        counselorId: COUNSELOR,
        title: 'Bài chưa nộp',
        description: 'Mô tả ban đầu',
        dueDate: '2026-12-31',
        status: 'assigned',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ex-hw-submitted',
        clientId: CLIENT,
        counselorId: COUNSELOR,
        title: 'Bài đã nộp',
        description: 'Mô tả bài đã nộp',
        dueDate: '2026-12-20',
        status: 'submitted',
        answer: JSON.stringify({ worksheetRows: [{ fieldId: 'f1', value: 'Câu trả lời' }] }),
        submittedAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ex-hw-other',
        clientId: OTHER_CLIENT,
        counselorId: OTHER_COUNSELOR,
        title: 'Bài của tham vấn viên khác',
        status: 'assigned',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(exerciseVersions).values({
      id: 'ex-hw-version-1',
      exerciseId: 'ex-hw-submitted',
      version: 1,
      answer: JSON.stringify({ worksheetRows: [{ fieldId: 'f1', value: 'Câu trả lời' }] }),
      submittedAt: now,
    });
  }

  it('update: tham vấn viên sửa được bài mình giao (title/description/dueDate)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      const updated = await service.update('ex-hw-assigned', {
        actor: { id: COUNSELOR, role: 'therapist' },
        title: 'Bài đã sửa',
        description: 'Mô tả mới',
        dueDate: '2027-01-15',
      });

      expect(updated.title).toBe('Bài đã sửa');
      expect(updated.description).toBe('Mô tả mới');
      expect(updated.dueDate).toBe('2027-01-15');
      // Không đụng vào trạng thái bài.
      expect(updated.status).toBe('assigned');
    } finally {
      await cleanup();
    }
  });

  it('update: chỉ cập nhật field được gửi, field khác giữ nguyên', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      const updated = await service.update('ex-hw-assigned', {
        actor: { id: COUNSELOR, role: 'therapist' },
        title: 'Chỉ đổi tiêu đề',
      });

      expect(updated.title).toBe('Chỉ đổi tiêu đề');
      expect(updated.description).toBe('Mô tả ban đầu');
      expect(updated.dueDate).toBe('2026-12-31');
    } finally {
      await cleanup();
    }
  });

  it('update: tham vấn viên KHÔNG sửa được bài của tham vấn viên khác (403)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      await expect(
        service.update('ex-hw-other', {
          actor: { id: COUNSELOR, role: 'therapist' },
          title: 'Cố sửa bài người khác',
        }),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      await cleanup();
    }
  });

  it('update: bệnh nhân KHÔNG sửa được bài của mình (403)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      await expect(
        service.update('ex-hw-assigned', {
          actor: { id: CLIENT, role: 'client' },
          title: 'Tự sửa bài',
        }),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      await cleanup();
    }
  });

  it('update: bài không tồn tại → 404', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      const service = new ExerciseService(db);
      await expect(
        service.update('ex-hw-khong-ton-tai', {
          actor: { id: COUNSELOR, role: 'therapist' },
          title: 'X',
        }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });

  it('update: không đổi được worksheet_snapshot sau khi bài đã nộp (409)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      await expect(
        service.update('ex-hw-submitted', {
          actor: { id: COUNSELOR, role: 'therapist' },
          worksheetSnapshot: {
            handoutId: 'h-1',
            title: 'Worksheet mới',
            fields: [{ id: 'f1', label: 'Cột 1', type: 'text' }],
          },
        }),
      ).rejects.toMatchObject({ status: 409 });
    } finally {
      await cleanup();
    }
  });

  it('update: đổi được worksheet_snapshot khi bài CHƯA nộp', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      const updated = await service.update('ex-hw-assigned', {
        actor: { id: COUNSELOR, role: 'therapist' },
        worksheetSnapshot: {
          handoutId: 'h-1',
          title: 'Worksheet mới',
          fields: [{ id: 'f1', label: 'Cột 1', type: 'text' }],
        },
      });

      expect(updated.worksheetSnapshot?.title).toBe('Worksheet mới');
      expect(updated.worksheetSnapshot?.handoutId).toBe('h-1');
    } finally {
      await cleanup();
    }
  });

  it('update: sửa bài đã nộp KHÔNG xoá answer / submittedAt / lịch sử', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      const updated = await service.update('ex-hw-submitted', {
        actor: { id: COUNSELOR, role: 'therapist' },
        title: 'Bài đã nộp — sửa tiêu đề',
      });

      expect(updated.title).toBe('Bài đã nộp — sửa tiêu đề');
      // Quan trọng: bài nộp của bệnh nhân phải được giữ nguyên.
      expect(updated.answer).toEqual({
        worksheetRows: [{ fieldId: 'f1', value: 'Câu trả lời' }],
      });
      expect(updated.submittedAt).not.toBeNull();
      expect(updated.status).toBe('submitted');
    } finally {
      await cleanup();
    }
  });

  it('softDelete: xoá mềm — bài biến mất khỏi list nhưng row còn trong DB', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      await service.softDelete('ex-hw-assigned', {
        actor: { id: COUNSELOR, role: 'therapist' },
      });

      // Không còn xuất hiện trong list.
      const listed = await service.list({ clientId: CLIENT, limit: 100 });
      expect(listed.map((r) => r.id)).not.toContain('ex-hw-assigned');
      expect(await service.getById('ex-hw-assigned')).toBeNull();

      // Row vẫn còn trong DB, chỉ có `deleted_at` được set.
      const raw = await db.select().top(1).from(exercises).where(eq(exercises.id, 'ex-hw-assigned'));
      expect(raw[0]).toBeDefined();
      expect(raw[0]?.deletedAt).not.toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('softDelete: KHÔNG xoá bài của tham vấn viên khác (403)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      await expect(
        service.softDelete('ex-hw-other', {
          actor: { id: COUNSELOR, role: 'therapist' },
        }),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      await cleanup();
    }
  });

  it('softDelete: bệnh nhân KHÔNG xoá được bài của mình (403)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      await expect(
        service.softDelete('ex-hw-assigned', {
          actor: { id: CLIENT, role: 'client' },
        }),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      await cleanup();
    }
  });

  it('softDelete: bài đã nộp — lịch sử nộp bài và điểm được giữ nguyên', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      await service.softDelete('ex-hw-submitted', {
        actor: { id: COUNSELOR, role: 'therapist' },
      });

      const raw = await db.select().top(1).from(exercises).where(eq(exercises.id, 'ex-hw-submitted'));
      expect(raw[0]?.deletedAt).not.toBeNull();
      expect(raw[0]?.answer).not.toBeNull();
      expect(raw[0]?.submittedAt).not.toBeNull();

      // `exercise_versions` không bị xoá.
      const versions = await db
        .select()
        .from(exerciseVersions)
        .where(eq(exerciseVersions.exerciseId, 'ex-hw-submitted'));
      expect(versions.length).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('softDelete: xoá lần thứ hai → 404 (bài đã bị xoá)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new ExerciseService(db);

      await service.softDelete('ex-hw-assigned', {
        actor: { id: COUNSELOR, role: 'therapist' },
      });

      await expect(
        service.softDelete('ex-hw-assigned', {
          actor: { id: COUNSELOR, role: 'therapist' },
        }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });
});
