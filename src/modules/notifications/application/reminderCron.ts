/**
 * @file reminderCron — Gui reminder cho upcoming sessions.
 *
 * Pattern: setInterval-based, 5 phut/lan.
 *
 * Phase 9.1 (ADR-002 §3.6):
 * - 1h reminder: scheduledAt trong [now+55m, now+65m] -> session_reminder_1h.
 * - 15m reminder: scheduledAt trong [now+10m, now+20m] -> session_reminder_15m (urgent).
 * - 48h proposed: status='proposed' + scheduledAt < now+48h + chua confirm -> session_proposed (nudge).
 *
 * Moi cap (session, reminder-type) chi gui 1 lan / phut (dedup qua query range).
 * Tuy nhien de tranh gui trung neu cron restart nhieu lan trong range, them:
 *   - Kiem tra NotificationLog trong 1h gan day cho (userId, event).
 */

import { and, count, eq, gte, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { logger } from '../../../core/logger/logger.js';
import { withDistributedLease } from '../../../core/cache/distributedLease.js';
import { type Db } from '../../../database/db.js';
import {
  exercises,
  notificationLogs,
  therapySessions,
  users,
} from '../../../database/drizzle/schema.js';
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';
import { NotificationService } from '../domain/notificationService.js';

const CRON_INTERVAL_MS = 60 * 1000;
const DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000;

let intervalHandle: NodeJS.Timeout | null = null;
let initialHandle: NodeJS.Timeout | null = null;

interface UpcomingSession {
  id: string;
  scheduledAt: string | null;
  counselorId: string | null;
  clientId: string | null;
  type: string;
  title: string | null;
}

/**
 * Lay cac session sap dien ra trong khoang [from, to].
 * Bo qua row co scheduledAt null (tranh test data seed loi).
 */
async function findSessionsInWindow(db: Db, from: Date, to: Date): Promise<UpcomingSession[]> {
  const rows = await db
    .select({
      id: therapySessions.id,
      scheduledAt: therapySessions.scheduledAt,
      counselorId: therapySessions.counselorId,
      clientId: therapySessions.clientId,
      type: therapySessions.type,
      title: therapySessions.title,
    })
    .from(therapySessions)
    .where(
      and(
        eq(therapySessions.status, 'scheduled'),
        isNull(therapySessions.deletedAt),
        isNotNull(therapySessions.scheduledAt),
        gte(therapySessions.scheduledAt, from.toISOString()),
        lt(therapySessions.scheduledAt, to.toISOString()),
      ),
    );
  return rows.filter((r): r is UpcomingSession & { scheduledAt: string } => r.scheduledAt !== null);
}

async function findProposedSessions(db: Db, beforeDate: Date): Promise<UpcomingSession[]> {
  const rows = await db
    .select({
      id: therapySessions.id,
      scheduledAt: therapySessions.scheduledAt,
      counselorId: therapySessions.counselorId,
      clientId: therapySessions.clientId,
      type: therapySessions.type,
      title: therapySessions.title,
    })
    .from(therapySessions)
    .where(
      and(
        eq(therapySessions.status, 'proposed'),
        isNull(therapySessions.deletedAt),
        isNotNull(therapySessions.scheduledAt),
        lt(therapySessions.scheduledAt, beforeDate.toISOString()),
      ),
    );
  return rows.filter((r): r is UpcomingSession & { scheduledAt: string } => r.scheduledAt !== null);
}

/** Kiem tra trong N phut gan day da co log cho (user, event, sessionId) chua. */
async function hasRecentLog(
  db: Db,
  userId: string,
  eventType: string,
  sessionId: string,
  windowMs: number,
): Promise<boolean> {
  const since = new Date(Date.now() - windowMs).toISOString();
  const rows = await db
    .select({ n: count() })
    .from(notificationLogs)
    .where(
      and(
        eq(notificationLogs.userId, userId),
        eq(notificationLogs.eventType, eventType),
        sql`COALESCE(JSON_VALUE(CAST(${notificationLogs.context} AS nvarchar(max)), '$.data.reminderKey'), JSON_VALUE(CAST(${notificationLogs.context} AS nvarchar(max)), '$.data.sessionId')) = ${sessionId}`,
        eq(notificationLogs.channel, 'in_app'),
        inArray(notificationLogs.status, ['sent', 'skipped']),
        gte(notificationLogs.createdAt, since),
      ),
    );
  return Number(rows[0]?.n ?? 0) > 0;
}

async function dispatchReminder(
  db: Db,
  service: NotificationService,
  session: UpcomingSession,
  eventType: 'session_reminder_1h' | 'session_reminder_15m' | 'session_proposed',
  assertOwned: () => Promise<void>,
): Promise<number> {
  if (!session.counselorId && !session.clientId) return 0;

  const targets: { userId: string; role: 'counselor' | 'client' }[] = [];
  if (session.counselorId) targets.push({ userId: session.counselorId, role: 'counselor' });
  if (session.clientId) targets.push({ userId: session.clientId, role: 'client' });

  let sent = 0;
  for (const t of targets) {
    // Dedup: skip neu da log trong 10 phut
    const reminderKey = `${session.id}:${session.scheduledAt}`;
    const dup = await hasRecentLog(db, t.userId, eventType, reminderKey, DEDUPE_WINDOW_MS);
    if (dup) continue;

    const counterpart = t.role === 'counselor' ? session.clientId : session.counselorId;
    let counterpartName: string | null = null;
    if (counterpart) {
      // Biệt danh + mã định danh — không phải tên pháp lý. Notification đi
      // tới cả hai bên nên không được lộ tên thật của bên đối diện.
      const rows = await db
        .select({ nickname: users.nickname, uniqueCode: users.uniqueCode })
        .top(1)
        .from(users)
        .where(and(eq(users.id, counterpart), isNull(users.deletedAt)));
      const found = rows[0];
      if (found) counterpartName = formatDisplayIdentity(found.nickname, found.uniqueCode);
    }

    await assertOwned();
    await service.dispatch(eventType, {
      userId: t.userId,
      actorId: null,
      actionUrl: t.role === 'counselor' ? '/therapist/schedule' : '/client/sessions',
      data: {
        sessionId: session.id,
        reminderKey,
        scheduledAt: session.scheduledAt!,
        sessionType: session.title ?? 'Buổi hẹn',
        proposedAt: session.scheduledAt!,
        format: session.type,
        counterpartName: counterpartName ?? 'doi phuong',
        recipientName: '',
      },
    });
    sent += 1;
  }
  return sent;
}

async function tick(db: Db, assertOwned: () => Promise<void>): Promise<void> {
  const service = new NotificationService(db);
  const now = new Date();

  // 1h reminder window: [now+55m, now+65m]
  const oneHourFrom = new Date(now.getTime() + 55 * 60_000);
  const oneHourTo = new Date(now.getTime() + 65 * 60_000);
  const oneHourSessions = await findSessionsInWindow(db, oneHourFrom, oneHourTo);

  // 15m reminder window: [now+10m, now+20m]
  const fifteenFrom = now;
  const fifteenTo = new Date(now.getTime() + 15 * 60_000);
  const fifteenSessions = await findSessionsInWindow(db, fifteenFrom, fifteenTo);

  // Proposed sessions older than 48h without confirmation
  const proposedBefore = new Date(now.getTime() + 48 * 60 * 60_000);
  const proposedSessions = await findProposedSessions(db, proposedBefore);

  let totalSent = 0;
  for (const s of oneHourSessions)
    totalSent += await dispatchReminder(db, service, s, 'session_reminder_1h', assertOwned);
  for (const s of fifteenSessions)
    totalSent += await dispatchReminder(db, service, s, 'session_reminder_15m', assertOwned);
  for (const s of proposedSessions)
    totalSent += await dispatchReminder(db, service, s, 'session_proposed', assertOwned);

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now);
  const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
    new Date(now.getTime() + 24 * 60 * 60_000),
  );
  const pending = await db
    .select({ id: exercises.id, clientId: exercises.clientId, dueDate: exercises.dueDate })
    .from(exercises)
    .where(
      and(
        isNull(exercises.deletedAt),
        inArray(exercises.status, ['assigned', 'in_progress']),
        gte(exercises.dueDate, today),
        lt(exercises.dueDate, tomorrow),
      ),
    );
  for (const exercise of pending) {
    const reminderKey = `${exercise.id}:${exercise.dueDate}`;
    if (
      await hasRecentLog(db, exercise.clientId, 'exercise_due_soon', reminderKey, DEDUPE_WINDOW_MS)
    )
      continue;
    await assertOwned();
    await service.dispatch('exercise_due_soon', {
      userId: exercise.clientId,
      actionUrl: `/client/sessions?tab=mine&exerciseId=${encodeURIComponent(exercise.id)}`,
      data: { exerciseId: exercise.id, dueDate: exercise.dueDate, reminderKey },
    });
    totalSent += 1;
  }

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
      {
        oneHour: oneHourSessions.length,
        fifteen: fifteenSessions.length,
        proposed: proposedSessions.length,
      },
      'Reminder cron: nothing to dispatch',
    );
  }
}

export function startReminderCron(db: Db): void {
  if (intervalHandle !== null) {
    logger.warn('Reminder cron already running; ignoring duplicate start');
    return;
  }

  const run = (): void => {
    void withDistributedLease('session-reminders', 60_000, (assertOwned) =>
      tick(db, assertOwned),
    ).catch((err: unknown) => logger.error({ err }, 'Reminder cron tick error'));
  };
  initialHandle = setTimeout(run, 15_000);
  intervalHandle = setInterval(run, CRON_INTERVAL_MS);
  logger.info({ intervalMs: CRON_INTERVAL_MS }, 'Reminder cron started');
}

export function stopReminderCron(): void {
  if (initialHandle !== null) {
    clearTimeout(initialHandle);
    initialHandle = null;
  }
  if (intervalHandle !== null) {
    clearInterval(intervalHandle);
    intervalHandle = null;
    logger.info('Reminder cron stopped');
  }
}
