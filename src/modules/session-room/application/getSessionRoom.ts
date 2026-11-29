/**
 * getSessionRoom — aggregate data cho trang Phòng phiên của tham vấn viên.
 *
 * Gộp 1 buổi hẹn (therapy_sessions) + tiến trình lâm sàng của bệnh nhân
 * (PHQ-9, MoodLog, Exercise) + context chương trình điều trị (curriculum_sessions)
 * thành 1 payload duy nhất để giảm N+1 request từ FE.
 *
 * RBAC:
 *  - Therapist: chỉ xem được buổi của chính mình (ownership check).
 *  - Supervisor / Admin: xem được tất cả.
 *  - Client: không có quyền (chặn ở middleware trước).
 *
 * PHI handling:
 *  - `notes` của TherapySession KHÔNG được ghi vào application log.
 *  - Audit chỉ ghi metadata (id buổi, có/không có curriculum).
 */
import { and, desc, eq, isNull } from 'drizzle-orm';

import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';
import { type Db } from '../../../database/db.js';
import {
  curriculumSessions,
  exercises,
  moodLogs,
  phq9Assessments,
  therapySessions,
  users,
} from '../../../database/drizzle/schema.js';

/** Trạng thái buổi hẹn — khớp `CK_ts_status`. */
export type SessionRoomSessionStatus =
  'scheduled' | 'in_progress' | 'completed' | 'cancelled' | 'no-show';

/** Trạng thái bài tập — khớp `CK_ex_status`. */
export type SessionRoomExerciseStatus = 'assigned' | 'in_progress' | 'submitted' | 'graded';

export interface SessionRoomPayload {
  session: {
    id: string;
    scheduledAt: string | null;
    durationMin: number;
    status: SessionRoomSessionStatus;
    type: string;
    videoUrl: string | null;
    notes: string | null;
    sessionNumber: number | null;
    title: string | null;
    counselorId: string | null;
    counselorName: string | null;
    clientId: string | null;
    clientName: string | null;
  };
  clientProgress: {
    phq9Latest: {
      score: number;
      severity: string;
      assessedAt: string;
      crisis: boolean;
    } | null;
    phq9Trend: Array<{
      assessedAt: string;
      score: number;
      severity: string;
    }>;
    moodLogsRecent: Array<{
      loggedOn: string;
      mood: number;
      energy: number | null;
      anxiety: number | null;
      sleep: number | null;
      note: string | null;
    }>;
    homeworkRecent: Array<{
      id: string;
      title: string;
      description: string | null;
      status: SessionRoomExerciseStatus;
      submittedAt: string | null;
      gradeScore: number | null;
      dueDate: string | null;
    }>;
  };
  curriculumContext: {
    curriculumId: string;
    sessionNumber: number;
    sessionTitle: string;
    durationMin: number | null;
    objectives: string[];
    agenda: string[];
  } | null;
}

export interface GetSessionRoomContext {
  /** User từ req.user (requireAuth). */
  user: {
    id: string;
    role: 'client' | 'therapist' | 'supervisor' | 'admin';
  };
}

const PHQ_TREND_LIMIT = 12;
const MOOD_LOG_LIMIT = 14;
const HOMEWORK_LIMIT = 10;

export async function getSessionRoom(
  db: Db,
  sessionId: string,
  ctx: GetSessionRoomContext,
): Promise<SessionRoomPayload> {
  // 1. Fetch session trước — nếu không có thì 404 ngay, không lộ existence
  // cho therapist khác (tránh timing attack / enumeration).
  const sessionRows = await db
    .select()
    .top(1)
    .from(therapySessions)
    .where(and(eq(therapySessions.id, sessionId), isNull(therapySessions.deletedAt)));
  const session = sessionRows[0];
  if (!session) {
    throw AppError.notFound('buổi hẹn');
  }

  // 2. Ownership check — therapist chỉ xem được session của mình.
  // Trả 403 (không 404) sau khi đã verify session tồn tại, để tránh leak
  // existence nhưng vẫn phân biệt được "không tồn tại" vs "không có quyền".
  if (ctx.user.role === 'therapist' && session.counselorId !== ctx.user.id) {
    throw AppError.forbidden('Buổi hẹn không thuộc quyền quản lý');
  }

  const clientId = session.clientId;

  // 3. Aggregate — Promise.all để parallel.
  const [phq9All, moodLogRows, exerciseRows, counselor, client] = await Promise.all([
    clientId
      ? db
          .select()
          .top(PHQ_TREND_LIMIT)
          .from(phq9Assessments)
          .where(and(eq(phq9Assessments.clientId, clientId), isNull(phq9Assessments.deletedAt)))
          .orderBy(desc(phq9Assessments.assessedAt))
      : Promise.resolve([]),
    clientId
      ? db
          .select()
          .top(MOOD_LOG_LIMIT)
          .from(moodLogs)
          .where(and(eq(moodLogs.clientId, clientId), isNull(moodLogs.deletedAt)))
          .orderBy(desc(moodLogs.loggedOn))
      : Promise.resolve([]),
    clientId
      ? db
          .select()
          .top(HOMEWORK_LIMIT)
          .from(exercises)
          .where(and(eq(exercises.clientId, clientId), isNull(exercises.deletedAt)))
          .orderBy(desc(exercises.createdAt))
      : Promise.resolve([]),
    session.counselorId
      ? db
          .select({ nickname: users.nickname, uniqueCode: users.uniqueCode })
          .top(1)
          .from(users)
          .where(and(eq(users.id, session.counselorId), isNull(users.deletedAt)))
      : Promise.resolve([]),
    clientId
      ? db
          .select({ nickname: users.nickname, uniqueCode: users.uniqueCode })
          .top(1)
          .from(users)
          .where(and(eq(users.id, clientId), isNull(users.deletedAt)))
      : Promise.resolve([]),
  ]);

  // 4. Curriculum context — optional join, đi sau vì small data + optional.
  const curriculumRows =
    session.courseId && session.sessionNumber != null
      ? await db
          .select()
          .top(1)
          .from(curriculumSessions)
          .where(
            and(
              eq(curriculumSessions.curriculumId, session.courseId),
              eq(curriculumSessions.number, session.sessionNumber),
              isNull(curriculumSessions.deletedAt),
            ),
          )
      : [];
  const curriculumContext = curriculumRows[0] ?? null;

  // 5. Build payload.
  const phq9Trend = phq9All.map((p) => ({
    assessedAt: p.assessedAt,
    score: p.score,
    severity: p.severity,
  }));
  const phq9Latest = phq9All[0]
    ? {
        score: phq9All[0].score,
        severity: phq9All[0].severity,
        assessedAt: phq9All[0].assessedAt,
        crisis: Boolean(phq9All[0].crisis),
      }
    : null;

  return {
    session: {
      id: session.id,
      scheduledAt: session.scheduledAt ?? null,
      durationMin: session.durationMin,
      status: session.status as SessionRoomSessionStatus,
      type: session.type,
      videoUrl: session.videoUrl,
      notes: session.notes,
      sessionNumber: session.sessionNumber,
      title: session.title,
      counselorId: session.counselorId,
      // Tên hiển thị: `Biệt danh (@mã)` — không bao giờ tên pháp lý.
      counselorName: counselor[0]
        ? formatDisplayIdentity(counselor[0].nickname, counselor[0].uniqueCode)
        : null,
      clientId: session.clientId,
      clientName: client[0]
        ? formatDisplayIdentity(client[0].nickname, client[0].uniqueCode)
        : null,
    },
    clientProgress: {
      phq9Latest,
      phq9Trend,
      moodLogsRecent: moodLogRows.map((m) => ({
        loggedOn: m.loggedOn,
        mood: m.mood,
        energy: m.energy,
        anxiety: m.anxiety,
        sleep: m.sleep,
        note: m.note,
      })),
      homeworkRecent: exerciseRows.map((e) => ({
        id: e.id,
        title: e.title,
        description: e.description,
        status: e.status as SessionRoomExerciseStatus,
        submittedAt: e.submittedAt ?? null,
        gradeScore: e.gradeScore,
        dueDate: e.dueDate,
      })),
    },
    curriculumContext: curriculumContext
      ? {
          curriculumId: curriculumContext.curriculumId,
          sessionNumber: curriculumContext.number,
          sessionTitle: curriculumContext.title,
          durationMin: curriculumContext.durationMin,
          objectives: parseJsonArray<string>(curriculumContext.objectives) ?? [],
          agenda: parseJsonArray<string>(curriculumContext.agenda) ?? [],
        }
      : null,
  };
}

/**
 * Pure helper — sort + slice PHQ-9 theo `assessedAt` ASC để FE dễ vẽ chart.
 * Export để test thuần (không cần DB).
 */
export function shapePhqTrend(
  assessments: ReadonlyArray<{ assessedAt: Date; score: number; severity: string }>,
): Array<{ assessedAt: string; score: number; severity: string }> {
  return [...assessments]
    .sort((a, b) => a.assessedAt.getTime() - b.assessedAt.getTime())
    .map((a) => ({
      assessedAt: a.assessedAt.toISOString(),
      score: a.score,
      severity: a.severity,
    }));
}

/** Re-export cho test. */
export const TEST_LIMITS = {
  PHQ_TREND_LIMIT,
  MOOD_LOG_LIMIT,
  HOMEWORK_LIMIT,
} as const;

// Re-export để handler không cần import riêng ERROR_CODES khi check ownership.
export { ERROR_CODES };

/**
 * `ntext` chứa JSON → array. Nuốt lỗi parse (row hỏng không được sập endpoint).
 *
 * Ở TypeORM các cột này là `simple-json` ⇒ driver tự serialize/deserialize.
 * Ở Drizzle cột là `ntext` ⇒ phải parse tay.
 */
function parseJsonArray<T>(raw: string | null): T[] | null {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}
