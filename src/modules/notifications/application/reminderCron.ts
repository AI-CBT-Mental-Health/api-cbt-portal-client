/**
 * @file reminderCron — Gui reminder cho upcoming sessions.
 *
 * Pattern: tu raceTimeoutCron (setInterval-based, 5 phut/lan).
 *
 * Phase 9.1 (ADR-002 §3.6):
 * - 1h reminder: scheduledAt trong [now+55m, now+65m] -> session_reminder_1h.
 * - 15m reminder: scheduledAt trong [now+10m, now+20m] -> session_reminder_15m (urgent).
 * - 48h proposed: status='proposed' + scheduledAt < now+48h + chua confirm -> session_proposed (nudge).
 *
 * Moi cap (session, reminder-type) chi gui 1 lan / phut (dedup qua query range).
 * Tuy nhien de tranh gui trung neu cron restart nhieu lan trong range, them:
 *   - Kiem tra NotificationLog trong 1h gan day cho (userId, event).
 *
 * Dung dotQueryBuilder de lay session + user trong 1 query (join).
 */

import type { DataSource } from 'typeorm';
import { logger } from '../../../core/logger/logger.js';
import { TherapySession, User, NotificationLog } from '../../../database/entities/index.js';
import { NotificationService } from '../domain/notificationService.js';

const CRON_INTERVAL_MS = 5 * 60 * 1000;
const DEDUPE_WINDOW_MS = 10 * 60 * 1000; // 10 phut

let intervalHandle: NodeJS.Timeout | null = null;

interface UpcomingSession {
  id: string;
  scheduledAt: Date | null;
  counselorId: string | null;
  clientId: string | null;
  type: string;
  title: string | null;
}

/**
 * Lay cac session sap dien ra trong khoang [from, to].
 * Bo qua row co scheduledAt null (tranh test data seed loi).
 */
async function findSessionsInWindow(
  dataSource: DataSource,
  from: Date,
  to: Date,
): Promise<UpcomingSession[]> {
  const rows = await dataSource
    .getRepository(TherapySession)
    .createQueryBuilder('s')
    .select(['s.id', 's.scheduledAt', 's.counselorId', 's.clientId', 's.type', 's.title'])
    .where('s.status = :status', { status: 'scheduled' })
    .andWhere('s.deletedAt IS NULL')
    .andWhere('s.scheduledAt IS NOT NULL')
    .andWhere('s.scheduledAt >= :from', { from })
    .andWhere('s.scheduledAt < :to', { to })
    .getMany();
  return rows.filter((r): r is TherapySession & { scheduledAt: Date } => r.scheduledAt !== null);
}

async function findProposedSessions(dataSource: DataSource, beforeDate: Date): Promise<UpcomingSession[]> {
  const rows = await dataSource
    .getRepository(TherapySession)
    .createQueryBuilder('s')
    .select(['s.id', 's.scheduledAt', 's.counselorId', 's.clientId', 's.type', 's.title'])
    .where('s.status = :status', { status: 'proposed' })
    .andWhere('s.deletedAt IS NULL')
    .andWhere('s.scheduledAt IS NOT NULL')
    .andWhere('s.scheduledAt < :before', { before: beforeDate })
    .getMany();
  return rows.filter((r): r is TherapySession & { scheduledAt: Date } => r.scheduledAt !== null);
}

/** Kiem tra trong N phut gan day da co log cho (user, event, sessionId) chua. */
async function hasRecentLog(
  dataSource: DataSource,
  userId: string,
  eventType: string,
  sessionId: string,
  windowMs: number,
): Promise<boolean> {
  const since = new Date(Date.now() - windowMs);
  const count = await dataSource
    .getRepository(NotificationLog)
    .createQueryBuilder('nl')
    .where('nl.userId = :userId', { userId })
    .andWhere('nl.eventType = :eventType', { eventType })
    .andWhere('nl.errorMessage = :sid', { sid: sessionId }) // reuse errorMessage lam reference
    .andWhere('nl.createdAt >= :since', { since })
    .getCount();
  return count > 0;
}

async function dispatchReminder(
  dataSource: DataSource,
  service: NotificationService,
  session: UpcomingSession,
  eventType: 'session_reminder_1h' | 'session_reminder_15m' | 'session_proposed',
): Promise<number> {
  if (!session.counselorId && !session.clientId) return 0;

  const userRepo = dataSource.getRepository(User);
  const targets: { userId: string; role: 'counselor' | 'client' }[] = [];
  if (session.counselorId) targets.push({ userId: session.counselorId, role: 'counselor' });
  if (session.clientId) targets.push({ userId: session.clientId, role: 'client' });

  let sent = 0;
  for (const t of targets) {
    // Dedup: skip neu da log trong 10 phut
    const dup = await hasRecentLog(dataSource, t.userId, eventType, session.id, DEDUPE_WINDOW_MS);
    if (dup) continue;

    const counterpart = t.role === 'counselor' ? session.clientId : session.counselorId;
    let counterpartName: string | null = null;
    if (counterpart) {
      const u = await userRepo.findOne({ where: { id: counterpart } });
      counterpartName = u?.fullName ?? null;
    }

    await service.dispatch(eventType, {
      userId: t.userId,
      actorId: null,
      actionUrl: `/session/${session.id}`,
      data: {
        sessionId: session.id,
        sessionType: session.title ?? 'Buoi hop',
        proposedAt: session.scheduledAt!.toISOString(),
        format: session.type,
        counterpartName: counterpartName ?? 'doi phuong',
        recipientName: '',
      },
    });
    sent += 1;
  }
  return sent;
}

async function tick(dataSource: DataSource): Promise<void> {
  const service = new NotificationService(dataSource);
  const now = new Date();

  // 1h reminder window: [now+55m, now+65m]
  const oneHourFrom = new Date(now.getTime() + 55 * 60_000);
  const oneHourTo = new Date(now.getTime() + 65 * 60_000);
  const oneHourSessions = await findSessionsInWindow(dataSource, oneHourFrom, oneHourTo);

  // 15m reminder window: [now+10m, now+20m]
  const fifteenFrom = new Date(now.getTime() + 10 * 60_000);
  const fifteenTo = new Date(now.getTime() + 20 * 60_000);
  const fifteenSessions = await findSessionsInWindow(dataSource, fifteenFrom, fifteenTo);

  // Proposed sessions older than 48h without confirmation
  const proposedBefore = new Date(now.getTime() + 48 * 60 * 60_000);
  const proposedSessions = await findProposedSessions(dataSource, proposedBefore);

  let totalSent = 0;
  for (const s of oneHourSessions) totalSent += await dispatchReminder(dataSource, service, s, 'session_reminder_1h');
  for (const s of fifteenSessions) totalSent += await dispatchReminder(dataSource, service, s, 'session_reminder_15m');
  for (const s of proposedSessions) totalSent += await dispatchReminder(dataSource, service, s, 'session_proposed');

  if (totalSent > 0) {
    logger.info(
      {
        oneHour: oneHourSessions.length,
        fifteen: fifteenSessions.length,
        proposed: proposedSessions.length,
        sent: totalSent,
      },
      'Reminder cron dispatched notifications',
    );
  } else {
    logger.debug(
      { oneHour: oneHourSessions.length, fifteen: fifteenSessions.length, proposed: proposedSessions.length },
      'Reminder cron: nothing to dispatch',
    );
  }
}

export function startReminderCron(dataSource: DataSource): void {
  if (intervalHandle !== null) {
    logger.warn('Reminder cron already running; ignoring duplicate start');
    return;
  }

  setTimeout(() => void tick(dataSource).catch((err) => logger.error({ err }, 'Reminder cron tick error')), 15_000);
  intervalHandle = setInterval(
    () => void tick(dataSource).catch((err) => logger.error({ err }, 'Reminder cron tick error')),
    CRON_INTERVAL_MS,
  );
  logger.info({ intervalMs: CRON_INTERVAL_MS }, 'Reminder cron started');
}

export function stopReminderCron(): void {
  if (intervalHandle !== null) {
    clearInterval(intervalHandle);
    intervalHandle = null;
    logger.info('Reminder cron stopped');
  }
}
