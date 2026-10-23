/**
 * Drizzle — barrel index.
 *
 * Pha 0: schema + db helpers + enum-check registry.
 * Pha 1+: migrations runner, check constraint applicator.
 */
export * from './schema.js';
export type { Schema } from './schema.js';
export {
  getDb,
  getDbSync,
  createDb,
  withTx,
  closeDb,
  pingDb,
  type Db,
  type IsolationLevel,
} from './db.js';
export { relations } from './relations.js';
export type { Relations } from './relations.js';
export { rowsAffected, rawRows } from './mssqlResult.js';
export {
  CK_USERS_ROLE_VALUES,
  CK_USERS_STATUS_VALUES,
  CK_PHQ9_SEVERITY_VALUES,
  CK_ALERTS_SEVERITY_VALUES,
  CK_ALERTS_STATUS_VALUES,
  ENUM_CHECKS_FOR_PHASE_1,
  ENUM_CHECKS,
  RANGE_CHECKS,
  TOTAL_CHECKS,
} from './enum-checks.js';
export type { EnumCheck, RangeCheck } from './enum-checks.js';
