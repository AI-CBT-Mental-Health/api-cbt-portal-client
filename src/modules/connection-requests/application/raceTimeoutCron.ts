/**
 * Race timeout cron — escalate timed-out races moi 5 phut.
 *
 * ADR-002 §3.1:
 * - Su dung setInterval thay node-cron (chua co trong deps, MVP chi can 1 cron).
 * - Race timeout = 2h (RACE_TIMEOUT_MS trong raceService.ts).
 * - Tim race voi status=pending + race_expires_at < NOW() -> alert supervisor.
 *
 * Se migrate sang node-cron neu can them cron jobs khac (retention, reminders, ...).
 */
import { logger } from '../../../core/logger/logger.js';
import type { DataSource } from 'typeorm';
import { RaceService } from './raceService.js';

/** Cron interval: 5 minutes. */
const CRON_INTERVAL_MS = 5 * 60 * 1000;

let intervalHandle: NodeJS.Timeout | null = null;

/** Bat dau cron. Idempotent (chi start 1 lan). */
export function startRaceTimeoutCron(dataSource: DataSource): void {
  if (intervalHandle !== null) {
    logger.warn('Race timeout cron already running; ignoring duplicate start');
    return;
  }

  const raceService = new RaceService(dataSource);

  const tick = async (): Promise<void> => {
    try {
      const count = await raceService.escalateTimedOutRaces();
      if (count > 0) {
        logger.info({ count }, 'Race timeout cron: escalated races');
      } else {
        logger.debug('Race timeout cron: no timed-out races found');
      }
    } catch (err) {
      logger.error({ err }, 'Race timeout cron error');
    }
  };

  // Run ngay 1 lan khi start (sau 10s de app on dinh)
  setTimeout(() => void tick(), 10_000);
  // Sau do moi 5 phut
  intervalHandle = setInterval(() => void tick(), CRON_INTERVAL_MS);
  logger.info({ intervalMs: CRON_INTERVAL_MS }, 'Race timeout cron started');
}

/** Dung cron (graceful shutdown). */
export function stopRaceTimeoutCron(): void {
  if (intervalHandle !== null) {
    clearInterval(intervalHandle);
    intervalHandle = null;
    logger.info('Race timeout cron stopped');
  }
}
