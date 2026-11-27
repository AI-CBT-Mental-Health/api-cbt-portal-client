/**
 * Integration test cho `DashboardService` (module `dashboard`, Pha 3).
 *
 * Module này **chỉ đọc** — không có `INSERT`/`UPDATE`. Vì vậy test tập trung vào
 * 4 chỗ dễ sai nhất, không cần test "tạo rồi xoá":
 *
 * 1. **`inArray` với danh sách rỗng.** Route cũ có đoạn
 *    `clientIds.length > 0 ? ... IN (:...ids) : []` — `IN ()` là SQL invalid.
 *    Nếu quên nhánh rỗng thì counselor chưa có client nào sẽ **500**.
 * 2. **`severityDistribution` phải trả đủ 5 khoá** (kể cả khi bằng 0).
 *    FE lập biểu đồ cố định 5 mức; thiếu khoá ⇒ mất cột, không phải lỗi JS.
 * 3. **`buildPhqTrend`** — `improved = null` khi điểm không đổi (không phải
 *    `false`); và `latest` lấy bản ghi **cuối theo thời gian**, không phải
 *    bản ghi cuối trong mảng nếu thứ tự sai.
 * 4. **`specialty` là `ntext`** (JSON string) ở Drizzle, không phải array.
 *
 * ## Dữ liệu test
 *
 * Seed bằng `INSERT` thẳng qua `db.execute` vì dashboard chỉ đọc. Xoá theo
 * `anon_code`/`user_id` test để không đụng dữ liệu thật trong DB.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, isNull } from 'drizzle-orm';

import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import {
  alerts,
  clientProfiles,
  counselorProfiles,
  gad7Assessments,
  moodLogs,
  phq9Assessments,
  quizzes,
  quizAssignments,
  safetyPlans,
  therapySessions,
} from '../../src/database/drizzle/schema.js';
import {
  DashboardService,
  buildPhqTrend,
  severityDistribution,
} from '../../src/modules/dashboard/application/DashboardService.js';

describe('Pha 3 — dashboard (Drizzle)', () => {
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

  const CLIENT_A = 'u-dash-test-a';
  const CLIENT_B = 'u-dash-test-b';
  const COUNSELOR = 'u-dash-test-counselor';
  const TEST_QUIZ_ID = 'qz-dash-test-1';
  const TEST_IDS = [CLIENT_A, CLIENT_B, COUNSELOR];

  async function cleanup() {
    const db = await getDb();
    const list = TEST_IDS.map((id) => `'${id}'`).join(',');
    await db.execute(`DELETE FROM mood_logs WHERE client_id IN (${list})`);
    await db.execute(`DELETE FROM alerts WHERE client_id IN (${list})`);
    await db.execute(`DELETE FROM therapy_sessions WHERE client_id IN (${list})`);
    await db.execute(`DELETE FROM phq9_assessments WHERE client_id IN (${list})`);
    await db.execute(`DELETE FROM gad7_assessments WHERE client_id IN (${list})`);
    await db.execute(`DELETE FROM safety_plans WHERE client_id IN (${list})`);
    await db.execute(`DELETE FROM client_profiles WHERE user_id IN (${list})`);
    await db.execute(`DELETE FROM counselor_profiles WHERE user_id IN (${list})`);
    await db.execute(`DELETE FROM quiz_assignments WHERE id LIKE 'qa-test-%'`);
    await db.execute(`DELETE FROM quizzes WHERE id = '${TEST_QUIZ_ID}'`);
    await db.execute(`DELETE FROM users WHERE id IN (${list})`);
  }

  async function seedUser(id: string, role: string, fullName: string) {
    const db = await getDb();
    await db.execute(
      `IF NOT EXISTS (SELECT 1 FROM users WHERE id = '${id}') ` +
        `INSERT INTO users (id, created_at, updated_at, email, password_hash, full_name, nickname, unique_code, role) ` +
        `VALUES ('${id}', GETDATE(), GETDATE(), '${id}@test.local', 'x', '${fullName}', 'Test 1', CONCAT('@', REPLACE('${id}', '-', '')), '${role}')`,
    );
  }

  async function seedFixtures() {
    const db = await getDb();
    const now = new Date().toISOString();

    await seedUser(CLIENT_A, 'client', 'Nguyễn Văn Alpha');
    await seedUser(CLIENT_B, 'client', 'Trần Thị Beta');
    await seedUser(COUNSELOR, 'therapist', 'Lê Thị Gamma');

    await db.insert(clientProfiles).values([
      {
        id: 'cp-test-a',
        userId: CLIENT_A,
        anonCode: 'ANON-A-TEST',
        severity: 'moderate',
        status: 'active',
        phq9Score: 12,
        totalSessions: 5,
        assignedCounselorId: COUNSELOR,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'cp-test-b',
        userId: CLIENT_B,
        anonCode: 'ANON-B-TEST',
        // `null` → KHÔNG được tính vào bất kỳ mức nào (giữ nguyên hành vi cũ).
        severity: null,
        status: 'active',
        totalSessions: 0,
        assignedCounselorId: COUNSELOR,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(counselorProfiles).values({
      id: 'ctr-test',
      userId: COUNSELOR,
      title: 'Thạc sĩ',
      // `ntext` = JSON string, KHÔNG phải array thẳng.
      specialty: JSON.stringify(['CBT', 'Depression']),
      crisisCompetent: true,
      createdAt: now,
      updatedAt: now,
    });

    // 3 lần đo PHQ-9: 20 → 15 → 10 (điểm giảm = cải thiện).
    await db.insert(phq9Assessments).values([
      {
        id: 'phq-test-1',
        clientId: CLIENT_A,
        score: 20,
        severity: 'severe',
        crisis: false,
        assessedAt: '2026-01-01T09:00:00.000Z',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'phq-test-2',
        clientId: CLIENT_A,
        score: 15,
        severity: 'moderately-severe',
        crisis: false,
        assessedAt: '2026-02-01T09:00:00.000Z',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'phq-test-3',
        clientId: CLIENT_A,
        score: 10,
        severity: 'moderate',
        crisis: false,
        assessedAt: '2026-03-01T09:00:00.000Z',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(gad7Assessments).values({
      id: 'gad-test-1',
      clientId: CLIENT_A,
      score: 8,
      severity: 'mild',
      assessedAt: '2026-03-01T09:00:00.000Z',
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(moodLogs).values([
      {
        id: 'ml-test-1',
        clientId: CLIENT_A,
        loggedOn: '2026-03-01',
        mood: 5,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ml-test-2',
        clientId: CLIENT_A,
        loggedOn: '2026-03-02',
        mood: 6,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(alerts).values([
      {
        id: 'al-test-pending',
        clientId: CLIENT_A,
        severity: 'high',
        title: 'Alert chờ',
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'al-test-resolved',
        clientId: CLIENT_A,
        severity: 'low',
        title: 'Alert xong',
        status: 'resolved',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'al-test-pending-b',
        clientId: CLIENT_B,
        severity: 'high',
        title: 'Alert chờ B',
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    // Ghi chú: `scheduledAt` khai báo `mode: 'string'` — Drizzle **không** tự
    // ép ISO→datetime2, mà gửi string thẳng. Vì vậy phải truyền đúng định
    // dạng MSSQL hiểu (`2099-12-03 09:00:00.000`), không phải ISO có `Z`
    // (`2099-12-03T09:00:00.000Z`) — MSSQL đọc chuỗi đó ra **2099-12-03 09:00
    // UTC**, lệch 7 giờ so với giá trị `Z` muốn có trong `mode:'string'`.
    await db.insert(therapySessions).values([
      {
        id: 'ses-test-1',
        clientId: CLIENT_A,
        counselorId: COUNSELOR,
        scheduledAt: '2099-12-01T09:00:00.000Z',
        durationMin: 50,
        status: 'scheduled',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ses-test-2',
        clientId: CLIENT_A,
        counselorId: COUNSELOR,
        scheduledAt: '2099-12-02T09:00:00.000Z',
        durationMin: 50,
        status: 'completed',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ses-test-3',
        clientId: CLIENT_A,
        counselorId: COUNSELOR,
        scheduledAt: '2099-12-03T09:00:00.000Z',
        durationMin: 50,
        status: 'completed',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(safetyPlans).values({
      id: 'sp-test-1',
      clientId: CLIENT_A,
      completionPercent: 60,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
  }

  // ------------------------------------------------------- hàm thuần (unit)

  /**
   * FE lập biểu đồ 5 mức cố định → phải luôn có đủ key, kể cả bằng 0.
   * Severity ngoài danh sách (viết tay trong DB) phải bị **bỏ qua**, không
   * tạo key mới — nếu không biểu đồ lệch.
   */
  describe('severityDistribution (hàm thuần)', () => {
    it('luôn trả đủ 5 khoá, kể cả khi không có dữ liệu', () => {
      expect(severityDistribution([])).toEqual({
        minimal: 0,
        mild: 0,
        moderate: 0,
        'moderately-severe': 0,
        severe: 0,
      });
    });

    it('đếm theo mức, bỏ qua null và giá trị lạ', () => {
      expect(
        severityDistribution([
          { severity: 'moderate' },
          { severity: 'moderate' },
          { severity: 'severe' },
          { severity: null },
          { severity: 'khong-ton-tai' },
        ]),
      ).toEqual({
        minimal: 0,
        mild: 0,
        moderate: 2,
        'moderately-severe': 0,
        severe: 1,
      });
    });
  });

  /**
   * `improved = null` khi điểm **không đổi** — phân biệt "không đổi" với
   * "xấu đi". Trả `false` cho case không đổi sẽ khiến biểu đồ vẽ mũi tên
   * đi xuống oan.
   */
  describe('buildPhqTrend (hàm thuần)', () => {
    it('rỗng → toàn bộ null', () => {
      expect(buildPhqTrend([])).toEqual({
        latest: null,
        latestSeverity: null,
        changeFromFirst: null,
        improved: null,
      });
    });

    it('chỉ 1 lần đo → change = 0, improved = null (không phải false)', () => {
      const trend = buildPhqTrend([
        { score: 12, assessedAt: '2026-01-01T00:00:00.000Z', severity: 'moderate' },
      ]);
      expect(trend.latest).toBe(12);
      expect(trend.latestSeverity).toBe('moderate');
      expect(trend.changeFromFirst).toBe(0);
      expect(trend.improved).toBeNull();
    });

    it('điểm giảm → improved = true; điểm tăng → improved = false', () => {
      expect(
        buildPhqTrend([
          { score: 20, assessedAt: '2026-01-01T00:00:00.000Z', severity: 'severe' },
          { score: 10, assessedAt: '2026-03-01T00:00:00.000Z', severity: 'moderate' },
        ]),
      ).toMatchObject({ latest: 10, changeFromFirst: -10, improved: true });

      expect(
        buildPhqTrend([
          { score: 5, assessedAt: '2026-01-01T00:00:00.000Z', severity: 'mild' },
          { score: 15, assessedAt: '2026-03-01T00:00:00.000Z', severity: 'moderately-severe' },
        ]),
      ).toMatchObject({ latest: 15, changeFromFirst: 10, improved: false });
    });
  });

  // -------------------------------------------------------- endpoint data

  it('clientDashboard: đếm mood/alert/enrollment đúng, alert chỉ tính pending', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new DashboardService(db);

      const data = await service.clientDashboard(CLIENT_A);

      expect(data.profile).not.toBeNull();
      expect(data.counts.moodLogs).toBe(2);
      // 2 alert nhưng chỉ 1 `pending` → phải lọc status.
      expect(data.counts.pendingAlerts).toBe(1);
      expect(data.phq9History).toHaveLength(3);
      // Lịch sử PHQ-9 **mới nhất trước**.
      expect(data.phq9History[0]?.id).toBe('phq-test-3');
      expect(data.gad7History).toHaveLength(1);
      expect(data.safetyPlan?.completionPercent).toBe(60);
      // Counselor đã gán → phải trả về (specialty parse từ ntext).
      expect(data.counselor?.id).toBe(COUNSELOR);
      expect(data.counselor?.specialty).toBe('CBT, Depression');
      // Quyền riêng tư: KHÔNG trả avatar/email/phone.
      expect(data.counselor?.email).toBeNull();
      expect(data.counselor?.phone).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('clientDashboard: client chưa có profile → profile null, không lỗi', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new DashboardService(db);

      // User có profile nhưng profile đã xoá mềm.
      await db
        .update(clientProfiles)
        .set({ deletedAt: new Date().toISOString() })
        .where(eq(clientProfiles.userId, CLIENT_A));

      const data = await service.clientDashboard(CLIENT_A);
      expect(data.profile).toBeNull();
      // Lịch sử đo vẫn còn (không phụ thuộc profile).
      expect(data.phq9History).toHaveLength(3);
    } finally {
      await cleanup();
    }
  });

  it('therapistDashboard: chỉ trả client được giao, không lẫn của người khác', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new DashboardService(db);

      const data = await service.therapistDashboard(COUNSELOR);
      expect(data.clients.map((c) => c.id).sort()).toEqual([CLIENT_A, CLIENT_B]);

      // `severityLabel` dịch sang tiếng Việt.
      const clientA = data.clients.find((c) => c.id === CLIENT_A);
      expect(clientA?.severity).toBe('moderate');
      expect(clientA?.severityLabel).toBeTruthy();
      expect(clientA?.anonCode).toBe('ANON-A-TEST');
      expect(clientA?.phq9Score).toBe(12);

      // `severity = null` → label null, không phải chuỗi rỗng.
      const clientB = data.clients.find((c) => c.id === CLIENT_B);
      expect(clientB?.severity).toBeNull();
      expect(clientB?.severityLabel).toBeNull();

      // Only future scheduled sessions belong in the upcoming list.
      expect(data.upcomingSessions).toHaveLength(1);
      expect(data.upcomingSessions[0]?.id).toBe('ses-test-1');
      expect(data.counts.upcomingSessions).toBe(1);
      // 2 alert pending của 2 client đều thuộc counselor này.
      expect(data.counts.pendingAlerts).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('therapistDashboard: excludes past and inactive sessions and counts beyond the display limit', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const now = new Date().toISOString();
      await db.insert(therapySessions).values([
        ...Array.from({ length: 11 }, (_, index) => ({
          id: `ses-dash-future-${index}`,
          clientId: CLIENT_A,
          counselorId: COUNSELOR,
          scheduledAt: `2099-12-${String(index + 4).padStart(2, '0')}T09:00:00.000Z`,
          status: 'scheduled',
          createdAt: now,
          updatedAt: now,
        })),
        ...[
          { id: 'ses-dash-past', status: 'scheduled', scheduledAt: '2000-01-01T09:00:00.000Z' },
          {
            id: 'ses-dash-cancelled',
            status: 'cancelled',
            scheduledAt: '2099-01-01T09:00:00.000Z',
          },
          {
            id: 'ses-dash-deleted',
            status: 'scheduled',
            scheduledAt: '2099-01-01T09:00:00.000Z',
            deletedAt: now,
          },
        ].map((session) => ({
          ...session,
          clientId: CLIENT_A,
          counselorId: COUNSELOR,
          createdAt: now,
          updatedAt: now,
        })),
      ]);
      const data = await new DashboardService(db).therapistDashboard(COUNSELOR);
      expect(data.counts.upcomingSessions).toBe(12);
      expect(data.upcomingSessions).toHaveLength(10);
      expect(data.upcomingSessions[0]?.id).toBe('ses-test-1');
      expect(
        data.upcomingSessions.every(
          (session) =>
            session.status === 'scheduled' &&
            session.scheduledAt !== null &&
            session.scheduledAt >= now,
        ),
      ).toBe(true);
    } finally {
      await cleanup();
    }
  });

  /**
   * Counselor **chưa có client nào** → danh sách rỗng.
   * Đây là chỗ route cũ phải có nhánh `clientIds.length > 0 ? ... : []`;
   * bỏ nhánh ⇒ `IN ()` ⇒ SQL error ⇒ 500.
   */
  it('therapistDashboard: counselor chưa có client → không lỗi SQL, counts = 0', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      // Gỡ counselor khỏi **cả 2** client — chỉ gỡ một thì còn client của
      // counselor khác trong DB và danh sách vẫn không rỗng.
      await db
        .update(clientProfiles)
        .set({ assignedCounselorId: null })
        .where(inArray(clientProfiles.userId, [CLIENT_A, CLIENT_B]));

      const service = new DashboardService(db);
      const data = await service.therapistDashboard(COUNSELOR);

      expect(data.clients).toHaveLength(0);
      expect(data.counts.clients).toBe(0);
      expect(data.pendingAlerts).toHaveLength(0);
      expect(data.counts.pendingAlerts).toBe(0);
    } finally {
      await cleanup();
    }
  });

  it('supervisorDashboard: đếm session theo status trong khoảng from/to (bao hàm biên)', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new DashboardService(db);

      // 3 buổi: 1 scheduled + 2 completed, tất cả trong 12/2099.
      const all = await service.supervisorDashboard({
        from: '2099-01-01T00:00:00.000Z',
        to: '2099-12-31T00:00:00.000Z',
      });
      expect(all.sessions.inRange).toBe(3);
      expect(all.sessions.byStatus.completed).toBe(2);
      expect(all.sessions.byStatus.scheduled).toBe(1);

      // Khoảng thu hẹp lấy đúng 2 buổi 02 + 03/12 (biên bao hàm).
      const ranged = await service.supervisorDashboard({
        from: '2099-12-02T09:00:00.000Z',
        to: '2099-12-03T09:00:00.000Z',
      });
      expect(ranged.sessions.inRange).toBe(2);
      expect(ranged.sessions.byStatus.completed).toBe(2);

      // Biên `from` đúng bằng `scheduledAt` → row phải được bao hàm (gte).
      const fromBoundary = await service.supervisorDashboard({
        from: '2099-12-03T09:00:00.000Z',
      });
      expect(fromBoundary.sessions.inRange).toBe(1);
      expect(fromBoundary.sessions.byStatus.completed).toBe(1);

      // Biên `to` đúng bằng `scheduledAt` → cũng bao hàm (lte).
      // Phải truyền **cả** `from` và `to`: chỉ `to` thì các session thật
      // trong DB (năm 2026) cũng `<= to` và lọt vào kết quả.
      const toBoundary = await service.supervisorDashboard({
        from: '2099-12-01T09:00:00.000Z',
        to: '2099-12-01T09:00:00.000Z',
      });
      expect(toBoundary.sessions.inRange).toBe(1);
      expect(toBoundary.sessions.byStatus.scheduled).toBe(1);

      // Khoảng không có buổi nào → byStatus rỗng (object thưa), inRange = 0.
      const empty = await service.supervisorDashboard({
        from: '2098-01-01T00:00:00.000Z',
        to: '2098-12-31T00:00:00.000Z',
      });
      expect(empty.sessions.inRange).toBe(0);
      expect(empty.sessions.byStatus).toEqual({});
    } finally {
      await cleanup();
    }
  });

  it('supervisorDashboard: severity đếm đủ 5 khoá, client không có severity thì bị bỏ qua', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new DashboardService(db);

      const data = await service.supervisorDashboard({});
      // 5 khoá luôn tồn tại kể cả bằng 0.
      expect(Object.keys(data.clientSeverity).sort()).toEqual([
        'mild',
        'minimal',
        'moderate',
        'moderately-severe',
        'severe',
      ]);
      // CLIENT_B có `severity = null` → không tính vào đâu cả.
      expect(data.clientSeverity.moderate).toBeGreaterThanOrEqual(1);
    } finally {
      await cleanup();
    }
  });

  it('clientDetail: client không tồn tại → 404', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new DashboardService(db);

      await expect(service.clientDetail('u-khong-ton-tai-777')).rejects.toMatchObject({
        status: 404,
      });
    } finally {
      await cleanup();
    }
  });

  it('clientDetail: trend lấy PHQ-9 mới nhất, sessions sort tăng dần', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new DashboardService(db);

      const data = await service.clientDetail(CLIENT_A);

      // PHQ-9: 20 → 15 → 10 ⇒ change = -10, improved = true.
      expect(data.trend.latest).toBe(10);
      expect(data.trend.latestSeverity).toBe('moderate');
      expect(data.trend.changeFromFirst).toBe(-10);
      expect(data.trend.improved).toBe(true);

      expect(data.phq9History).toHaveLength(3);
      expect(data.sessions).toHaveLength(3);
      expect(data.sessions[0]?.id).toBe('ses-test-1');
      expect(data.alerts).toHaveLength(2);
      // Alert sort mới nhất trước.
      expect(data.alerts[0]?.id).toBe('al-test-pending');
    } finally {
      await cleanup();
    }
  });

  it('quizStats: chỉ tính assignment có cả score và maxScore', async () => {
    if (!dbOk) return;
    const db = await getDb();
    await cleanup();
    try {
      await seedFixtures();
      const service = new DashboardService(db);

      // 1. Assignment chấm **đầy đủ** (có score + maxScore) → được tính vào TB.
      // 2. Assignment chỉ có score (thiếu maxScore) → KHÔNG được tính.
      await db.insert(quizzes).values({
        id: TEST_QUIZ_ID,
        title: 'Quiz test dashboard',
      });
      await db.insert(quizAssignments).values([
        {
          id: 'qa-test-scored',
          quizId: TEST_QUIZ_ID,
          clientId: CLIENT_A,
          status: 'completed',
          score: 50,
          maxScore: 100,
        },
        {
          id: 'qa-test-partial',
          quizId: TEST_QUIZ_ID,
          clientId: CLIENT_A,
          status: 'in_progress',
          score: 100,
          maxScore: null,
        },
      ]);

      const stats = await service.quizStats();

      expect(typeof stats.total).toBe('number');
      expect(typeof stats.completed).toBe('number');
      expect(typeof stats.inProgress).toBe('number');

      // Tính lại kỳ vọng từ chính dữ liệu trong DB (độc lập với seed có sẵn):
      // chỉ row có **cả** score và maxScore mới được tính.
      const rows = await db.select().from(quizAssignments).where(isNull(quizAssignments.deletedAt));
      const scored = rows.filter((a) => a.score != null && a.maxScore);
      const expectedAverage =
        scored.length === 0
          ? 0
          : Math.round(
              scored.reduce((acc, a) => acc + ((a.score ?? 0) / (a.maxScore || 1)) * 100, 0) /
                scored.length,
            );
      expect(stats.averageScore).toBe(expectedAverage);

      // Fixture của test phải thực sự nằm trong tập `scored` — nếu không thì
      // assertion trên là vô nghĩa (trung bình có thể đúng nhờ dữ liệu seed).
      expect(scored.map((a) => a.id)).toContain('qa-test-scored');
      expect(scored.map((a) => a.id)).not.toContain('qa-test-partial');
    } finally {
      await cleanup();
    }
  });
});
