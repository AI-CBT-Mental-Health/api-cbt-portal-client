/**
 * Integration test cho `TherapySessionService` (module `therapy-sessions`, Pha 3).
 *
 * Module này có **3 điểm dễ sai nhất** khi chuyển từ TypeORM sang Drizzle:
 *
 * 1. **`simple-json` ở 2 bảng.** `RecurringRule.byDay` (`number[]`) và
 *    `RecurringRule.exceptions` (`string[]`) đều là `simple-json` ở TypeORM,
 *    còn Drizzle khai báo `ntext` → phải `JSON.stringify`/`parse`. Nếu quên,
 *    `expandRecurrence` sẽ lặp sai số buổi hoặc không bỏ qua ngày ngoại lệ.
 * 2. **`createQueryBuilder` với khoảng thời gian** (`from`/`to`) — phải dựng
 *    `and(gte, lte)`. Lọc sai dấu thì lịch trả về bừa cả quá khứ lẫn tương lai.
 * 3. **Soft delete + set `status='cancelled'` phải là 2 lệnh.** Route cũ gọi
 *    `softDelete()` rồi `update({ status: 'cancelled' })`. Bỏ bước thứ hai thì
 *    lịch đã hủy vẫn hiện `scheduled` ở mọi báo cáo (vì các báo cáo khác
 *    có thể query không lọc `deleted_at`).
 *
 * ## Lưu ý về `status`
 *
 * Entity TypeORM khai báo `'in_progress'` nhưng `SESSION_STATUSES` ở route và
 * `CK_ts_status` ở DB **không** có giá trị này. Service giữ nguyên danh sách
 * của route (5 trạng thái) để không đổi hợp đồng API — xem ghi chú trong
 * `TherapySessionService.ts`.
 *
 * ## Dọn dẹp
 *
 * Xoá theo `LIKE 'ses-test-%'` **và** theo `clientId`/`counselorId` thuộc user
 * test — `create()` sinh id `ses-<ts>` không có prefix test.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like, or } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import {
  recurringRules,
  therapySessions,
  treatmentCurricula,
  curriculumSessions,
  enrollments,
} from '../../src/database/drizzle/schema.js';
import { TherapySessionService } from '../../src/modules/therapy-sessions/application/TherapySessionService.js';

describe('Pha 3 — therapy-sessions (Drizzle)', () => {
  let dbOk = false;

  beforeAll(async () => {
    dbOk = await ensureDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('MSSQL container sẵn sàng', () => {
    expect(dbOk).toBe(true);
  });

  const CLIENT = 'u-ses-test-client';
  const COUNSELOR = 'u-ses-test-counselor';
  const COURSE = 'ses-test-curriculum';

  async function cleanup() {
    const db = await getDb();
    await db
      .delete(therapySessions)
      .where(
        or(
          like(therapySessions.id, 'ses-test-%'),
          eq(therapySessions.clientId, CLIENT),
          eq(therapySessions.counselorId, COUNSELOR),
        ),
      );
    await db.delete(recurringRules).where(like(recurringRules.id, 'rr-test-%'));
    await db.delete(enrollments).where(eq(enrollments.id, 'ses-test-enrollment'));
    await db.delete(curriculumSessions).where(eq(curriculumSessions.curriculumId, COURSE));
    await db.delete(treatmentCurricula).where(eq(treatmentCurricula.id, COURSE));
    await db.execute(`DELETE FROM users WHERE id IN ('${CLIENT}', '${COUNSELOR}')`);
  }

  async function seedUser(id: string, role: string) {
    const db = await getDb();
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${id}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
        `VALUES ('${id}', GETDATE(), GETDATE(), '${id}@test.local', 'x', '${id}', 'Test 1', CONCAT('@', REPLACE('${id}', '-', '')), '${role}')`,
    );
  }

  async function seedFixtures() {
    const db = await getDb();
    const now = new Date().toISOString();

    await seedUser(CLIENT, 'client');
    await seedUser(COUNSELOR, 'therapist');
    await db
      .insert(treatmentCurricula)
      .values({ id: COURSE, title: 'Schedule test', sessionCount: 3 });
    await db.insert(curriculumSessions).values({
      id: 'ses-test-lesson',
      curriculumId: COURSE,
      number: 3,
      title: 'Lesson 3',
    });
    await db.insert(enrollments).values({
      id: 'ses-test-enrollment',
      clientId: CLIENT,
      counselorId: COUNSELOR,
      curriculumId: COURSE,
      status: 'active',
    });

    await db.insert(therapySessions).values([
      {
        id: 'ses-test-past',
        clientId: CLIENT,
        counselorId: COUNSELOR,
        title: 'Buổi quá khứ',
        scheduledAt: '2026-01-10T09:00:00.000Z',
        durationMin: 50,
        status: 'completed',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ses-test-future',
        courseId: COURSE,
        sessionNumber: 3,
        clientId: CLIENT,
        counselorId: COUNSELOR,
        title: 'Buổi tương lai',
        scheduledAt: '2026-12-10T09:00:00.000Z',
        durationMin: 50,
        status: 'scheduled',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ses-test-other-client',
        clientId: null,
        counselorId: COUNSELOR,
        title: 'Buổi chung',
        scheduledAt: '2026-12-11T09:00:00.000Z',
        durationMin: 50,
        status: 'scheduled',
        createdAt: now,
        updatedAt: now,
      },
    ]);
  }

  it('create: buổi đơn — ghi đúng field, status=scheduled, mặc định durationMin=50', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      const created = await service.createOne({
        clientId: CLIENT,
        clientName: 'Bệnh nhân A',
        counselorId: COUNSELOR,
        courseId: COURSE,
        sessionNumber: 3,
        title: 'Buổi 3',
        scheduledAt: '2026-11-01T09:00:00.000Z',
        type: 'video',
      });

      expect(created.id).toMatch(/^ses-/);
      expect(created.status).toBe('scheduled');
      expect(created.durationMin).toBe(50);
      expect(created.clientId).toBe(CLIENT);
      expect(created.clientName).toBe('Bệnh nhân A');
      expect(created.counselorId).toBe(COUNSELOR);
      expect(created.courseId).toBe(COURSE);
      expect(created.sessionNumber).toBe(3);
      expect(created.scheduledAt).toBe('2026-11-01T09:00:00.000Z');
      expect(created.videoUrl).toBeNull();
      expect(created.notes).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('create: clientId/counselorId không tồn tại → 404 (không để lỗi FK thành 500)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      await expect(
        service.createOne({
          clientId: 'u-khong-ton-tai-999',
          counselorId: COUNSELOR,
          courseId: COURSE,
          sessionNumber: 3,
          title: 'Lịch sai client',
          scheduledAt: '2026-11-01T09:00:00.000Z',
          type: 'video',
        }),
      ).rejects.toMatchObject({ status: 404 });

      await expect(
        service.createOne({
          clientId: CLIENT,
          counselorId: 'u-khong-ton-tai-999',
          courseId: COURSE,
          sessionNumber: 3,
          title: 'Lịch sai counselor',
          scheduledAt: '2026-11-01T09:00:00.000Z',
          type: 'video',
        }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });

  /**
   * Lọc khoảng thời gian là chỗ dễ sai nhất (`createQueryBuilder` → `and(gte, lte)`).
   * Test canh cả 2 biên: `from` và `to` đều phải bao hàm (inclusive).
   */
  it('list: lọc from/to (bao hàm biên) + clientId + limit, sort scheduledAt tăng dần', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      // Chỉ trong khoảng giữa 2026, **và** thuộc client test — vì DB có sẵn
      // lịch thật nên lọc mỗi khoảng ngày sẽ dính dữ liệu ngoài.
      const ranged = await service.list({
        clientId: CLIENT,
        from: '2026-06-01T00:00:00.000Z',
        to: '2026-12-31T00:00:00.000Z',
        limit: 100,
      });
      expect(ranged.map((s) => s.id)).toEqual(['ses-test-future']);

      // `from` đúng bằng `scheduledAt` → row phải được bao hàm (gte, không phải gt).
      const inclusive = await service.list({
        clientId: CLIENT,
        from: '2026-01-10T09:00:00.000Z',
        limit: 100,
      });
      expect(inclusive.map((s) => s.id)).toContain('ses-test-past');

      // `to` đúng bằng `scheduledAt` → cũng phải bao hàm (lte, không phải lt).
      const inclusiveTo = await service.list({
        clientId: CLIENT,
        to: '2026-01-10T09:00:00.000Z',
        limit: 100,
      });
      expect(inclusiveTo.map((s) => s.id)).toContain('ses-test-past');

      // Lọc clientId — buổi chung (`clientId = null`) không lọt vào.
      const forClient = await service.list({ clientId: CLIENT, limit: 100 });
      expect(forClient.map((s) => s.id).sort()).toEqual(['ses-test-future', 'ses-test-past']);

      // Sort tăng dần theo scheduledAt.
      const all = await service.list({ clientId: CLIENT, limit: 100 });
      const times = all.map((s) => s.scheduledAt ?? '');
      expect(times).toEqual([...times].sort());

      // `limit` được áp dụng.
      const limited = await service.list({ clientId: CLIENT, limit: 1 });
      expect(limited).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('list: lọc counselorId + status', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      const byCounselor = await service.list({ counselorId: COUNSELOR, limit: 100 });
      expect(byCounselor.map((s) => s.id)).toContain('ses-test-other-client');

      const completed = await service.list({
        counselorId: COUNSELOR,
        status: 'completed',
        limit: 100,
      });
      expect(completed.map((s) => s.id)).toEqual(['ses-test-past']);
    } finally {
      await cleanup();
    }
  });

  it('list: bỏ qua buổi đã soft-delete', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      await db
        .update(therapySessions)
        .set({ deletedAt: new Date().toISOString() })
        .where(eq(therapySessions.id, 'ses-test-past'));

      const rows = await service.list({ clientId: CLIENT, limit: 100 });
      expect(rows.map((s) => s.id)).not.toContain('ses-test-past');
    } finally {
      await cleanup();
    }
  });

  /**
   * Tạo lịch lặp lại: đây là chỗ `simple-json` (`exceptions`) của TypeORM
   * trở thành `ntext` ở Drizzle. Nếu không parse `exceptions`, các ngày ngoại lệ
   * sẽ **không** bị bỏ qua → sinh ra buổi hẹp sai ngày.
   */
  it('createRecurring: expand quy tac weekly, tôn trọng count + bỏ qua exceptions', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      const ruleId = 'rr-test-weekly';
      // 2026-11-02 là thứ Hai. weekly/interval 1 → 02, 09, 16, 23, 30.
      // `count = 5` giới hạn tối đa 5 buổi (thiếu `count` ⇒ mặc định 60 —
      // xem test kế bên). `exceptions` bỏ 09 + 16/11/2026 → còn 3 buổi.
      await db.insert(recurringRules).values({
        id: ruleId,
        frequency: 'weekly',
        interval: 1,
        count: 5,
        // `simple-json` ở TypeORM → `ntext` ở Drizzle: PHẢI là JSON string.
        exceptions: JSON.stringify(['2026-11-09', '2026-11-16']),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const created = await service.createRecurring(
        {
          clientId: CLIENT,
          counselorId: COUNSELOR,
          courseId: COURSE,
          sessionNumber: 3,
          title: 'Buổi lặp',
          scheduledAt: '2026-11-02T09:00:00.000Z',
          type: 'video',
        },
        ruleId,
      );

      expect(created).toHaveLength(3);
      const dates = created.map((s) => s.scheduledAt ?? '').sort();
      expect(dates).toEqual(
        [
          '2026-11-02T09:00:00.000Z',
          '2026-11-23T09:00:00.000Z',
          '2026-11-30T09:00:00.000Z',
          // 5 lần: 02, 09, 16, 23, 30 → 09 + 16 bị loại ⇒ còn 3.
        ].sort(),
      );
      // Tất cả buổi đều trỏ về cùng rule + id có hậu tố thứ tự.
      expect(created.every((s) => s.recurringRuleId === ruleId)).toBe(true);
      expect(created[0]?.id).toMatch(/^ses-\d+-1$/);
      // `exceptions` **không** parse được ⇒ buổi sai ngày vẫn bị sinh ra.
      expect(created.every((s) => s.status === 'scheduled')).toBe(true);
    } finally {
      await cleanup();
    }
  });

  /**
   * Chống vô hạn: `count = null` ⇒ sinh tối đa 60 buổi, không phải 60/năm.
   * Route cũ cũng vậy (`limit = 60`) — nhưng không có test nào bảo vệ, nên
   * đổi số 60 đi cũng không ai biết.
   */
  it('createRecurring: count null ⇒ chặn ở 60 buổi (chống sinh vô hạn)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      const ruleId = 'rr-test-no-count';
      await db.insert(recurringRules).values({
        id: ruleId,
        frequency: 'daily',
        interval: 1,
        // count để null.
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const created = await service.createRecurring(
        {
          clientId: CLIENT,
          counselorId: COUNSELOR,
          courseId: COURSE,
          sessionNumber: 3,
          title: 'Buổi không giới hạn',
          scheduledAt: '2026-11-02T09:00:00.000Z',
          type: 'video',
        },
        ruleId,
      );

      expect(created).toHaveLength(60);
    } finally {
      await cleanup();
    }
  });

  it('createRecurring: tuân thủ endDate — không sinh buổi vượt quá ngày kết thúc', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      const ruleId = 'rr-test-bounded';
      await db.insert(recurringRules).values({
        id: ruleId,
        frequency: 'weekly',
        interval: 1,
        count: 10,
        endDate: '2026-11-16',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const created = await service.createRecurring(
        {
          clientId: CLIENT,
          counselorId: COUNSELOR,
          courseId: COURSE,
          sessionNumber: 3,
          title: 'Buổi có hạn',
          scheduledAt: '2026-11-02T09:00:00.000Z',
          type: 'video',
        },
        ruleId,
      );

      // 02/11, 09/11, 16/11 → 16/11 <= endDate nên giữ. 23/11 thì dừng.
      expect(created).toHaveLength(3);
      expect(created[created.length - 1]?.scheduledAt).toBe('2026-11-16T09:00:00.000Z');
    } finally {
      await cleanup();
    }
  });

  /**
   * Delete = **2 lệnh**: soft-delete + `status='cancelled'`.
   * Bỏ bước 2 thì lịch đã huỷ vẫn hiện `scheduled` ở nơi khác.
   */
  it('delete: soft-delete VÀ set status=cancelled', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      await service.delete('ses-test-future');

      const rows = await db
        .select()
        .top(1)
        .from(therapySessions)
        .where(eq(therapySessions.id, 'ses-test-future'));

      expect(rows[0]?.deletedAt).not.toBeNull();
      expect(rows[0]?.status).toBe('cancelled');

      // Và không còn lọt vào list.
      const listRows = await service.list({ clientId: CLIENT, limit: 100 });
      expect(listRows.map((s) => s.id)).not.toContain('ses-test-future');

      // Xoá lần 2 → 404 (vì đã soft-delete).
      await expect(service.delete('ses-test-future')).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });

  it('createRecurring: quy tac không tồn tại → 404', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      await expect(
        service.createRecurring(
          {
            clientId: CLIENT,
            counselorId: COUNSELOR,
            title: 'Buổi sai rule',
            scheduledAt: '2026-11-02T09:00:00.000Z',
            type: 'video',
          },
          'rr-khong-ton-tai',
        ),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });

  it('update: chỉ set field được patch, giữ nguyên field khác', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      const updated = await service.update('ses-test-future', {
        status: 'completed',
        scheduledAt: '2026-12-10T14:30:00.000Z',
      });

      expect(updated.status).toBe('completed');
      expect(updated.scheduledAt).toBe('2026-12-10T14:30:00.000Z');
      // Không đụng tới các field khác.
      expect(updated.title).toBe('Buổi tương lai');
      expect(updated.durationMin).toBe(50);
      expect(updated.clientId).toBe(CLIENT);
    } finally {
      await cleanup();
    }
  });

  it('update: patch rỗng → 422, session không tồn tại → 404', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      await expect(service.update('ses-test-future', {})).rejects.toMatchObject({ status: 422 });
      await expect(
        service.update('ses-khong-ton-tai', { status: 'completed' }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await cleanup();
    }
  });

  it('listRecurringRules: trả về byDay/exceptions đã parse thành array', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new TherapySessionService(db);

      await db.insert(recurringRules).values({
        id: 'rr-test-json',
        frequency: 'weekly',
        interval: 2,
        byDay: JSON.stringify([1, 3, 5]),
        exceptions: JSON.stringify(['2026-11-09']),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const rules = await service.listRecurringRules();
      const rule = rules.find((r) => r.id === 'rr-test-json');

      expect(rule).toBeDefined();
      // PHẢI là array, không phải JSON string (hợp đồng với FE).
      expect(rule?.byDay).toEqual([1, 3, 5]);
      expect(rule?.exceptions).toEqual(['2026-11-09']);
      expect(rule?.frequency).toBe('weekly');
      expect(rule?.interval).toBe(2);
    } finally {
      await cleanup();
    }
  });
});
