/**
 * Enum-check constraint scripts — Pha 0.
 *
 * `drizzle-kit pull` KHONG doc duoc `CHECK CONSTRAINT` cua MSSQL → sau khi
 * `pull` sinh schema, ta phai apply lai rang buoc enum cho cac cot dang
 * duoc entity/route khai bao union string.
 *
 * File nay chua NOI DUNG SQL thuan, khong phai executable script. Muc dich:
 * - Document ro mot enum check nao dang duoc bao ve.
 * - Pha 1 se build mot script `npm run drizzle:apply-checks` de chay file
 *   `0000_enum_checks.sql` (se sinh tu dong hoac viet tay khi pha 2+).
 *
 * Canh bao: CHECK trong MSSQL co syntax khac Postgres:
 *   ALTER TABLE [users] WITH NOCHECK
 *     ADD CONSTRAINT [CK_users_role] CHECK ([role] IN ('client','therapist',...))
 *
 * Dung `WITH NOCHECK` de KHONG validate lai row hien co (Drizzle se tao row
 * moi qua parameter binding, khong can validate; row cu da duoc TypeORM dat
 * trong khaong an toan trong cac truong hop).
 */

/** Roles accepted by `users.role`. */
export const CK_USERS_ROLE_VALUES = [
  'client',
  'therapist',
  'supervisor',
  'admin',
] as const;

/** Statuses accepted by `users.status`. */
export const CK_USERS_STATUS_VALUES = [
  'active',
  'inactive',
  'locked',
  // Tuong lai neu them, cap nhat CHECK constraint tuong ung.
] as const;

/** Severity cho `phq9_assessments.severity`. */
export const CK_PHQ9_SEVERITY_VALUES = [
  'minimal',
  'mild',
  'moderate',
  'moderately-severe',
  'severe',
  // Frontend mock con dung `moderate_severe` (snake_case); chuan hoa sang
  // hyphen truoc khi INSERT.
] as const;

/** Severity cho `alerts.severity`. */
export const CK_ALERTS_SEVERITY_VALUES = ['low', 'medium', 'high'] as const;

/** Status cho `alerts.status`. */
export const CK_ALERTS_STATUS_VALUES = [
  'pending',
  'acknowledged',
  'resolved',
  'dismissed',
] as const;

/**
 * Snap-shot cac constraint can apply o pha 1+. Source of truth la
 * `tests/unit/enum-constraints.test.ts` parse migration TypeORM cu va
 * match union literal trong entity.
 *
 * Khi migrate den tung bang, ta them constraint theo thu tu dich la:
 *   ALTER TABLE [tbl] WITH NOCHECK ADD CONSTRAINT [CK_tbl_col] CHECK
 *   ([col] IN ('val1', 'val2', ...));
 */
export const ENUM_CHECKS_FOR_PHASE_1 = [
  {
    table: 'users',
    constraint: 'CK_users_role',
    column: 'role',
    values: CK_USERS_ROLE_VALUES,
  },
  {
    table: 'users',
    constraint: 'CK_users_status',
    column: 'status',
    values: CK_USERS_STATUS_VALUES,
  },
  {
    table: 'phq9_assessments',
    constraint: 'CK_phq9_severity',
    column: 'severity',
    values: CK_PHQ9_SEVERITY_VALUES,
  },
  {
    table: 'alerts',
    constraint: 'CK_alerts_severity',
    column: 'severity',
    values: CK_ALERTS_SEVERITY_VALUES,
  },
  {
    table: 'alerts',
    constraint: 'CK_alerts_status',
    column: 'status',
    values: CK_ALERTS_STATUS_VALUES,
  },
] as const;
