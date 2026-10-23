/**
 * @file retentionCron — Daily job chạy retention policy.
 *
 * Pattern giống raceTimeoutCron / reminderCron: setInterval-based (không cần
 * node-cron vì code base hiện tại không dùng). Interval 1h, mỗi lần tick kiểm
 * tra giờ hiện tại có trong [02:00, 03:00] không, nếu có → chạy applyPolicy cho
 * mỗi rule.
 *
 * Idempotent (đã run trong 23h qua → skip).
 *
 * ## Pha 4 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`; không còn `new RetentionArchiver(dataSource)`.
 */
import { logger } from '../../../core/logger/logger.js';
import { type Db } from '../../../database/db.js';
import { RetentionArchiver, type ApplyResult } from './retentionArchiver.js';

const CHECK_INTERVAL_MS = 60 * 60 * 1000; // 1h
const RUN_HOUR_START = 2; // 02:00 local
const RUN_HOUR_END = 3; // 03:00 local

let intervalHandle: NodeJS.Timeout | null = null;
let lastRunDateKey: string | null = null;

async function tick(db: Db): Promise<void> {
  const now = new Date();
  const todayKey = now.toISOString().slice(0, 10); // 'YYYY-MM-DD'
  if (lastRunDateKey === todayKey) return; // đã run hôm nay

  if (now.getHours() < RUN_HOUR_START || now.getHours() >= RUN_HOUR_END) return;

  logger.info({ date: todayKey }, 'Retention cron: starting daily run');
  lastRunDateKey = todayKey;

  try {
    const archiver = new RetentionArchiver(db);
    const rules = await archiver.loadRules();
    const results: ApplyResult[] = [];
    for (const rule of rules) {
      try {
        const r = await archiver.applyPolicy(rule, now);
        results.push(r);
        if (r.rowCount > 0) {
          logger.info(
            { entity: r.entity, action: r.action, rowCount: r.rowCount, durationMs: r.durationMs },
            'Retention applied',
          );
        }
      } catch (err) {
        logger.error({ err, rule }, 'Retention policy failed');
      }
    }
    logger.info(
      { total: results.length, totalRows: results.reduce((s, r) => s + r.rowCount, 0) },
      'Retention cron: done',
    );
  } catch (err) {
    logger.error({ err }, 'Retention cron: tick error');
  }
}

export function startRetentionCron(db: Db): void {
  if (intervalHandle !== null) {
    logger.warn('Retention cron already running; ignoring duplicate start');
    return;
  }

  // Tick ngay khi start (cho test/manual trigger) + mỗi 1h
  setTimeout(
    () => void tick(db).catch((err) => logger.error({ err }, 'Retention cron tick error')),
    30_000,
  );
  intervalHandle = setInterval(
    () => void tick(db).catch((err) => logger.error({ err }, 'Retention cron tick error')),
    CHECK_INTERVAL_MS,
  );
  logger.info(
    { intervalMs: CHECK_INTERVAL_MS, runHour: `${RUN_HOUR_START}:00-${RUN_HOUR_END}:00` },
    'Retention cron started',
  );
}

export function stopRetentionCron(): void {
  if (intervalHandle !== null) {
    clearInterval(intervalHandle);
    intervalHandle = null;
    logger.info('Retention cron stopped');
  }
}

/** Test helper: force run (không check hour). */
export async function runRetentionNow(db: Db): Promise<ApplyResult[]> {
  lastRunDateKey = null; // reset
  const archiver = new RetentionArchiver(db);
  const rules = await archiver.loadRules();
  const results: ApplyResult[] = [];
  for (const rule of rules) {
    const r = await archiver.applyPolicy(rule, new Date());
    results.push(r);
  }
  return results;
}