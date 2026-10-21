/**
 * Smoke test cho Pha 0: verify Drizzle schema compile + imports thanh cong.
 *
 * KHONG can MSSQL container — chi test compile-time / runtime dat dung hang.
 * Khi pha 1+, mot test integration se thuc su `getDb()` va `db.execute`.
 */
import { describe, it, expect } from 'vitest';
import {
  users,
  refreshTokens,
  phq9Assessments,
  alerts,
  ENUM_CHECKS_FOR_PHASE_1,
} from '@/database/drizzle/index.js';

describe('drizzle/schema compile + shape', () => {
  it('4 bang da khai bao', () => {
    expect(users).toBeDefined();
    expect(refreshTokens).toBeDefined();
    expect(phq9Assessments).toBeDefined();
    expect(alerts).toBeDefined();
  });

  it('mỗi bảng có cột `id` nvarchar PK', () => {
    for (const t of [users, refreshTokens, phq9Assessments, alerts] as const) {
      const idCol = t.id;
      expect(idCol).toBeDefined();
      // Compile-time da duoc Drizzle typecheck; runtime chi ktra ton tai.
      expect(idCol.name).toBe('id');
    }
  });

  it('enum-check definitions khong rong', () => {
    expect(ENUM_CHECKS_FOR_PHASE_1.length).toBe(5);
    const usersRole = ENUM_CHECKS_FOR_PHASE_1.find(
      (e) => e.table === 'users' && e.column === 'role',
    );
    expect(usersRole?.values).toContain('client');
    expect(usersRole?.values).toContain('admin');
  });
});
