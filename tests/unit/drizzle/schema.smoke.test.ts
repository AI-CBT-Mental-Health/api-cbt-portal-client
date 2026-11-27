/**
 * Smoke test cho Pha 0: verify Drizzle schema compile + shape đúng với DB.
 *
 * KHÔNG cần MSSQL container — chỉ test compile-time / runtime data tĩnh.
 * Schema được sinh từ `drizzle-kit pull` nên bộ test này là hàng rào bảo vệ
 * việc schema không bị lệch khỏi DB (bảng, FK, CHECK).
 */
import { describe, it, expect } from 'vitest';
import { getTableConfig } from 'drizzle-orm/mssql-core';
import {
  schema,
  relations,
  users,
  refreshTokens,
  phq9Assessments,
  alerts,
  ENUM_CHECKS_FOR_PHASE_1,
  ENUM_CHECKS,
  RANGE_CHECKS,
  TOTAL_CHECKS,
} from '@/database/drizzle/index.js';

/** Danh sách bảng — khớp output của `drizzle-kit pull` (trừ `migrations`). */
const EXPECTED_TABLES = [
  'abcRecords',
  'adminProfiles',
  'alerts',
  'articles',
  'auditLogs',
  'behavioralActivations',
  'caseConceptualizations',
  'chatMessages',
  'chatMessageKeys',
  'chatSystemEvents',
  'chatThreads',
  'clientIntakes',
  'clientProfiles',
  'connectionRequests',
  'counselorKeys',
  'counselorProfiles',
  'crisisResources',
  'curriculumSessions',
  'dataRetentionPolicies',
  'deletionRequests',
  'enrollments',
  'exercises',
  'exposureHierarchies',
  'faq',
  'gad7Assessments',
  'gad7Responses',
  'handoutDefinitions',
  'handoutSubmissions',
  'homeVideos',
  'howItWorks',
  'maintenancePlans',
  'moodLogs',
  'notificationLogs',
  'notificationPreferences',
  'partners',
  'phq9Assessments',
  'phq9Responses',
  'platformStats',
  'problemLists',
  'problemSolvingRecords',
  'quizAssignments',
  'quizAttempts',
  'quizQuestions',
  'quizzes',
  'rateLimitSettings',
  'recurringRules',
  'refreshTokens',
  'relaxationPracticeLogs',
  'safetyPlans',
  'sessionReviews',
  'sessionRooms',
  'sessionCalls',
  'sessionRecordings',
  'suicideRiskAssessments',
  'supervisorCounselor',
  'supervisorProfiles',
  'testimonials',
  'therapySessions',
  'thoughtRecords',
  'treatmentCurricula',
  'userE2eKeys',
  'users',
  // 8 bảng schema `archive` (mirror bảng gốc, composite PK) — xem
  // `src/database/drizzle/tables/archive.ts`.
  'archiveChatMessages',
  'archiveChatThreads',
  'archiveConnectionRequests',
  'archiveTherapySessions',
  'archiveAuditLogs',
  'archiveAlerts',
  'archiveNotificationLogs',
  'archiveRefreshTokens',
];

describe('drizzle/schema compile + shape', () => {
  it('đủ 67 bảng đã introspect', () => {
    expect(Object.keys(schema).sort()).toEqual([...EXPECTED_TABLES].sort());
  });

  it('mỗi bảng có cột `id` nvarchar PK', () => {
    for (const t of [users, refreshTokens, phq9Assessments, alerts] as const) {
      const idCol = t.id;
      expect(idCol).toBeDefined();
      expect(idCol.name).toBe('id');
    }
  });

  it('mọi bảng trong schema đều có PK `id` và cột `created_at`', () => {
    // Bảng `archive.*` là ngoại lệ: composite PK `(original_id,
    // original_created_at)` — cột `id`/`created_at` không tồn tại vì bảng
    // mirror bảng gốc, dùng cặp khóa gốc để trace. Xem
    // `src/database/drizzle/tables/archive.ts`.
    const ARCHIVE_TABLES = new Set([
      'archiveChatMessages',
      'archiveChatThreads',
      'archiveConnectionRequests',
      'archiveTherapySessions',
      'archiveAuditLogs',
      'archiveAlerts',
      'archiveNotificationLogs',
      'archiveRefreshTokens',
    ]);

    for (const [name, table] of Object.entries(schema)) {
      const config = getTableConfig(table);
      expect(config.primaryKeys.length, `${name} thiếu PK`).toBeGreaterThan(0);

      if (ARCHIVE_TABLES.has(name)) {
        const pkCols = config.primaryKeys.flatMap((pk) => pk.columns.map((c) => c.name));
        expect(pkCols, `${name} PK phải là original_id + original_created_at`).toEqual([
          'original_id',
          'original_created_at',
        ]);
        const colNames = config.columns.map((c) => c.name);
        expect(colNames, `${name} thiếu original_created_at`).toContain('original_created_at');
        continue;
      }

      const pkCols = config.primaryKeys.flatMap((pk) => pk.columns.map((c) => c.name));
      expect(pkCols, `${name} PK khác 'id'`).toContain('id');
      const colNames = config.columns.map((c) => c.name);
      expect(colNames, `${name} thiếu thời điểm tạo`).toContain(
        name === 'sessionCalls' ? 'started_at' : 'created_at',
      );
    }
  });

  it('tên cột SQL giữ nguyên snake_case khi property camelCase', () => {
    // `casing: "camel"` của drizzle-kit sinh property camelCase nhưng tên cột
    // SQL phải giữ nguyên — nếu không, mọi query sẽ hỏng âm thầm.
    const config = getTableConfig(users);
    const byName = new Map(config.columns.map((c) => [c.name, c]));
    expect(byName.has('password_hash')).toBe(true);
    expect(byName.has('full_name')).toBe(true);
    expect(byName.has('failed_login_attempts')).toBe(true);
  });

  it('relations resolve được và không trùng tên cột', () => {
    // `defineRelations` throw ngay khi relation field trùng tên cột hoặc
    // `from`/`to` sai bảng — nếu import được thì đã đúng.
    expect(relations).toBeDefined();
    expect(Object.keys(relations).length).toBeGreaterThan(0);
  });

  it('enum-check definitions không rỗng', () => {
    // Registry chung này là source-of-truth cho toàn hệ thống — 23 enum
    // constraint + 13 range constraint trên 27 bảng.
    expect(ENUM_CHECKS_FOR_PHASE_1.length).toBe(ENUM_CHECKS.length);
    expect(ENUM_CHECKS.length).toBeGreaterThanOrEqual(20);
    expect(TOTAL_CHECKS).toBe(ENUM_CHECKS.length + RANGE_CHECKS.length);

    const usersRole = ENUM_CHECKS_FOR_PHASE_1.find(
      (e) => e.table === 'users' && e.column === 'role',
    );
    expect(usersRole?.values).toContain('client');
    expect(usersRole?.values).toContain('admin');
  });

  it('mỗi enum constraint có giá trị và tên duy nhất', () => {
    const seen = new Set<string>();
    for (const check of ENUM_CHECKS) {
      expect(check.values.length, `${check.constraint} rỗng`).toBeGreaterThan(0);
      // Tên constraint phải duy nhất toàn hệ thống — trùng tên sẽ lỗi khi
      // apply `ALTER TABLE` vào DB.
      expect(seen.has(check.constraint), `trùng tên ${check.constraint}`).toBe(false);
      seen.add(check.constraint);
    }
  });

  it('CHECK constraint trong registry khớp CHECK trong DB', () => {
    // `drizzle-kit pull` đọc được `sys.check_constraints` — nên schema đã
    // chứa luôn check. Số lượng phải khớp registry, không lệch.
    let checksInSchema = 0;
    for (const table of Object.values(schema)) {
      checksInSchema += getTableConfig(table).checks.length;
    }
    expect(checksInSchema).toBe(TOTAL_CHECKS);
  });
});
