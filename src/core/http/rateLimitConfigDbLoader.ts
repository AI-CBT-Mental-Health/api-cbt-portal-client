/**
 * DB loader cho `rateLimitConfig.refreshRateLimitConfig`.
 *
 * Lay 1 row tu bang `rate_limit_settings`, map sang `RateLimitHotState`.
 *
 * Tach rieng de:
 * - Unit test khong can DataSource that (mock loader).
 * - Worker auto re-enable co the goi truc tiep khong qua cache layer.
 */
import type { DataSource } from 'typeorm';
import { RATE_LIMIT_KEYS, type RateLimitKey } from '../../database/entities/RateLimitSetting.js';
import type { RateLimitHotState } from './rateLimitConfig.js';

interface RateLimitRow {
  setting_key: RateLimitKey;
  is_disabled: number | boolean;
  expires_at: Date | null;
}

/** Doc 1 row tu DB, tra null neu khong ton tai. */
export async function loadKeyFromDb(
  dataSource: DataSource,
  key: RateLimitKey,
): Promise<RateLimitHotState | null> {
  const rows = (await dataSource.query(
    'SELECT setting_key, is_disabled, expires_at FROM rate_limit_settings WHERE setting_key = @0 AND deleted_at IS NULL',
    [key],
  )) as RateLimitRow[];
  if (rows.length === 0) return null;
  return rowToState(rows[0] as RateLimitRow);
}

/** Doc tat ca 3 key 1 query (parallel-friendly qua Promise.all). */
export async function loadAllFromDb(
  dataSource: DataSource,
): Promise<Array<{ key: RateLimitKey; state: RateLimitHotState | null }>> {
  return Promise.all(
    RATE_LIMIT_KEYS.map(async (key) => ({
      key,
      state: await loadKeyFromDb(dataSource, key),
    })),
  );
}

function rowToState(row: RateLimitRow): RateLimitHotState {
  return {
    isDisabled: Boolean(row.is_disabled),
    expiresAt: row.expires_at ? row.expires_at.getTime() : null,
  };
}

/**
 * Functional loader (Closure capture DataSource) dung cho
 * `rateLimitConfig.refreshRateLimitConfig({ loadFromDb })`.
 *
 * Lazy-init qua dynamic import de tranh vong import.
 */
export function makeDbLoader(
  dataSource: DataSource,
): (key: RateLimitKey) => Promise<RateLimitHotState | null> {
  return (key) => loadKeyFromDb(dataSource, key);
}

/**
 * Default loader — phai setup sau khi DataSource san sang. Route handler
 * module-level config goi `setDefaultDataSource()` luc startup.
 */
let _dataSource: DataSource | null = null;
export function setDefaultDataSource(dataSource: DataSource): void {
  _dataSource = dataSource;
}

/**
 * Lazy functional loader su dung default DataSource. Tra ve state enabled
 * neu DataSource chua init (fail-open — an toan hon fail-closed).
 */
export async function loadFromDb(
  key: RateLimitKey,
): Promise<RateLimitHotState | null> {
  if (!_dataSource || !_dataSource.isInitialized) {
    return { isDisabled: false, expiresAt: null };
  }
  return loadKeyFromDb(_dataSource, key);
}
