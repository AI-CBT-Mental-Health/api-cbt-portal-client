/**
 * Drizzle — barrel index.
 *
 * Pha 0 chi export schema + db helpers. Pha 1+ se them migrations runner,
 * check constraint applicator.
 */
export { users, refreshTokens, phq9Assessments, alerts, schema } from './schema.js';
export type { Schema } from './schema.js';
export {
  getDb,
  withTx,
  closeDb,
  pingDb,
  type Db,
} from './db.js';
export { relationsList } from './relations.js';
export {
  CK_USERS_ROLE_VALUES,
  CK_USERS_STATUS_VALUES,
  CK_PHQ9_SEVERITY_VALUES,
  CK_ALERTS_SEVERITY_VALUES,
  CK_ALERTS_STATUS_VALUES,
  ENUM_CHECKS_FOR_PHASE_1,
} from './enum-checks.js';
