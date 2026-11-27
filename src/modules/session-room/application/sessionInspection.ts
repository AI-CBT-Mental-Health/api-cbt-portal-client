import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import {
  therapySessions,
  sessionRooms,
  sessionCalls,
  sessionRecordings,
  enrollments,
  treatmentCurricula,
  users,
} from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';
import { AuditService } from '../../audit/application/AuditService.js';

type Viewer = { id: string; role: string };
function assertObserver(viewer: Viewer) {
  if (!['supervisor', 'admin'].includes(viewer.role)) throw AppError.forbidden();
}
function rows<T>(result: unknown): T[] {
  const value = result as { recordset?: T[]; rows?: T[] };
  return Array.isArray(result) ? (result as T[]) : (value.recordset ?? value.rows ?? []);
}
export async function listSessionInspections(
  db: Db,
  viewer: Viewer,
  filter: {
    search?: string;
    status?: string;
    from?: string;
    to?: string;
    page: number;
    limit: number;
  },
): Promise<{ sessions: Record<string, unknown>[]; total: number; page: number; limit: number }> {
  assertObserver(viewer);
  const search = `%${(filter.search || '').replace(/[[%_]/g, (c) => `[${c}]`)}%`;
  const where = sql`s.deleted_at IS NULL
    AND (${filter.status || ''} = '' OR s.status = ${filter.status || ''})
    AND (${filter.search || ''} = '' OR c.nickname LIKE ${search} OR c.unique_code LIKE ${search} OR t.nickname LIKE ${search} OR p.title LIKE ${search})
    ${filter.from ? sql`AND s.scheduled_at >= ${filter.from}` : sql``}
    ${filter.to ? sql`AND s.scheduled_at <= ${filter.to}` : sql``}`;
  const joins = sql`FROM therapy_sessions s LEFT JOIN users c ON c.id=s.client_id LEFT JOIN users t ON t.id=s.counselor_id LEFT JOIN treatment_curricula p ON p.id=s.course_id`;
  const data = rows<Record<string, unknown>>(
    await db.execute(
      sql`SELECT s.id, s.client_id AS clientId, s.course_id AS courseId, s.session_number AS sessionNumber, s.title, s.scheduled_at AS scheduledAt, s.duration_min AS durationMin, s.status, c.nickname AS clientName, c.unique_code AS clientCode, t.nickname AS therapistName, p.title AS courseTitle ${joins} WHERE ${where} ORDER BY s.scheduled_at DESC, s.id DESC OFFSET ${(filter.page - 1) * filter.limit} ROWS FETCH NEXT ${filter.limit} ROWS ONLY`,
    ),
  );
  const total =
    rows<{ total: number }>(
      await db.execute(sql`SELECT COUNT(*) AS total ${joins} WHERE ${where}`),
    )[0]?.total ?? 0;
  return { sessions: data, total, page: filter.page, limit: filter.limit };
}
/** Inspection never creates a room or changes its lifecycle. */
export function inspectSession(
  db: Db,
  id: string,
  viewer: Viewer,
): ReturnType<typeof loadInspection> {
  return loadInspection(db, id, viewer);
}
async function loadInspection(db: Db, id: string, viewer: Viewer) {
  assertObserver(viewer);
  const [session] = await db
    .select()
    .from(therapySessions)
    .where(and(eq(therapySessions.id, id), isNull(therapySessions.deletedAt)));
  if (!session) throw AppError.notFound('Phiên điều trị');
  const [room] = await db.select().from(sessionRooms).where(eq(sessionRooms.therapySessionId, id));
  const [enrollment] =
    session.clientId && session.courseId
      ? await db
          .select()
          .from(enrollments)
          .where(
            and(
              eq(enrollments.clientId, session.clientId),
              eq(enrollments.curriculumId, session.courseId),
              session.counselorId ? eq(enrollments.counselorId, session.counselorId) : undefined,
              isNull(enrollments.deletedAt),
            ),
          )
          .orderBy(desc(enrollments.createdAt))
      : [];
  const [curriculum] = session.courseId
    ? await db
        .select({ id: treatmentCurricula.id, title: treatmentCurricula.title })
        .from(treatmentCurricula)
        .where(eq(treatmentCurricula.id, session.courseId))
    : [];
  const people = await db
    .select({ id: users.id, nickname: users.nickname, uniqueCode: users.uniqueCode })
    .from(users)
    .where(
      inArray(
        users.id,
        [session.clientId, session.counselorId, enrollment?.cancelledBy].filter(
          (v): v is string => !!v,
        ),
      ),
    );
  const calls = room
    ? await db
        .select()
        .from(sessionCalls)
        .where(eq(sessionCalls.roomId, room.id))
        .orderBy(desc(sessionCalls.startedAt))
    : [];
  const recordings = room
    ? await db
        .select({
          id: sessionRecordings.id,
          callId: sessionRecordings.callId,
          durationSeconds: sessionRecordings.durationSeconds,
          createdAt: sessionRecordings.createdAt,
        })
        .from(sessionRecordings)
        .where(eq(sessionRecordings.roomId, room.id))
        .orderBy(desc(sessionRecordings.createdAt))
    : [];
  await new AuditService(db).record({
    actorId: viewer.id,
    action: 'view',
    entity: 'session_room',
    entityId: room?.id || id,
    metadata: { inspection: true },
  });
  return {
    session,
    curriculum: curriculum ?? null,
    client: people.find((p) => p.id === session.clientId),
    therapist: people.find((p) => p.id === session.counselorId),
    enrollment: enrollment
      ? {
          ...enrollment,
          cancelledByName: people.find((p) => p.id === enrollment.cancelledBy)?.nickname,
        }
      : null,
    room: room ?? null,
    calls,
    recordings,
  };
}
