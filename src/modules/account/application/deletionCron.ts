/**
 * @file deletionCron — Check DeletionRequest confirmed va den han → complete.
 *
 * Pattern: setInterval 1h, moi tick quet dr.status='confirmed' AND scheduledDeletionAt < now().
 *
 * ## Pha 4 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource` (xem `deletionService.ts`).
 */

import { logger } from '../../../core/logger/logger.js';
import { type Db } from '../../../database/db.js';
import { DeletionService } from '../domain/deletionService.js';

const CHECK_INTERVAL_MS = 60 * 60 * 1000; // 1h

let intervalHandle: NodeJS.Timeout | null = null;

async function tick(db: Db): Promise<void> {
  try {
    const service = new DeletionService(db);
    const due = await service.findDueForCompletion(new Date());
    if (due.length === 0) return;

    logger.info({ count: due.length }, 'Deletion cron: due requests found');
    for (const req of due) {
      try {
        await service.completeDeletion(req.userId, { ipAddress: null, userAgent: 'system-cron' });
        logger.info({ userId: req.userId, requestId: req.id }, 'Deletion cron: completed');
      } catch (err) {
        logger.error({ err, userId: req.userId }, 'Deletion cron: complete failed');
      }
    }
  } catch (err) {
    logger.error({ err }, 'Deletion cron: tick error');
  }
}

export function startDeletionCron(db: Db): void {
  if (intervalHandle !== null) {
    logger.warn('Deletion cron already running; ignoring duplicate start');
    return;
  }

  setTimeout(() => void tick(db).catch((err) => logger.error({ err }, 'Deletion cron tick error')), 45_000);
  intervalHandle = setInterval(
    () => void tick(db).catch((err) => logger.error({ err }, 'Deletion cron tick error')),
    CHECK_INTERVAL_MS,
  );
  logger.info({ intervalMs: CHECK_INTERVAL_MS }, 'Deletion cron started');
}

export function stopDeletionCron(): void {
  if (intervalHandle !== null) {
    clearInterval(intervalHandle);
    intervalHandle = null;
    logger.info('Deletion cron stopped');
  }
}
