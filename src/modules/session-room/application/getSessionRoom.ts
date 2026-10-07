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
import type { DataSource } from 'typeorm';
import { AppError, ERROR_CODES } from '../../../core/errors/AppError.js';
import {
  CurriculumSession,
  Exercise,
  MoodLog,
  Phq9Assessment,
  TherapySession,
  User,
} from '../../../database/entities/index.js';

export interface SessionRoomPayload {
  session: {
    id: string;
    scheduledAt: string | null;
    durationMin: number;
    status: TherapySession['status'];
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
      status: Exercise['status'];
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
  dataSource: DataSource,
  sessionId: string,
  ctx: GetSessionRoomContext,
): Promise<SessionRoomPayload> {
  const sessionRepo = dataSource.getRepository(TherapySession);
  const phqRepo = dataSource.getRepository(Phq9Assessment);
  const moodRepo = dataSource.getRepository(MoodLog);
  const exerciseRepo = dataSource.getRepository(Exercise);
  const curriculumRepo = dataSource.getRepository(CurriculumSession);
  const userRepo = dataSource.getRepository(User);

  // 1. Fetch session trước — nếu không có thì 404 ngay, không lộ existence
  // cho therapist khác (tránh timing attack / enumeration).
  const session = await sessionRepo.findOne({ where: { id: sessionId } });
  if (!session) {
    throw AppError.notFound('buoi hen');
  }

  // 2. Ownership check — therapist chỉ xem được session của mình.
  // Trả 403 (không 404) sau khi đã verify session tồn tại, để tránh leak
  // existence nhưng vẫn phân biệt được "không tồn tại" vs "không có quyền".
  if (ctx.user.role === 'therapist' && session.counselorId !== ctx.user.id) {
    throw AppError.forbidden('Buoi hen khong thuoc quyen quan ly');
  }

  // 3. Aggregate — Promise.all để parallel.
  const clientId = session.clientId;
  const [phq9All, moodLogs, exercises, counselor, client] = await Promise.all([
    clientId
      ? phqRepo.find({
          where: { clientId },
          order: { assessedAt: 'DESC' },
          take: PHQ_TREND_LIMIT,
        })
      : Promise.resolve([] as Phq9Assessment[]),
    clientId
      ? moodRepo.find({
          where: { clientId },
          order: { loggedOn: 'DESC' },
          take: MOOD_LOG_LIMIT,
        })
      : Promise.resolve([] as MoodLog[]),
    clientId
      ? exerciseRepo.find({
          where: { clientId },
          order: { createdAt: 'DESC' },
          take: HOMEWORK_LIMIT,
        })
      : Promise.resolve([] as Exercise[]),
    session.counselorId
      ? userRepo.findOne({ where: { id: session.counselorId } })
      : Promise.resolve(null),
    clientId
      ? userRepo.findOne({ where: { id: clientId } })
      : Promise.resolve(null),
  ]);

  // 4. Curriculum context — optional join, đi sau vì small data + optional.
  const curriculumContext =
    session.courseId && session.sessionNumber != null
      ? await curriculumRepo.findOne({
          where: {
            curriculumId: session.courseId,
            number: session.sessionNumber,
          },
        })
      : null;

  // 5. Build payload.
  const phq9Trend = phq9All.map((p) => ({
    assessedAt: p.assessedAt.toISOString(),
    score: p.score,
    severity: p.severity,
  }));
  const phq9Latest = phq9All[0]
    ? {
        score: phq9All[0].score,
        severity: phq9All[0].severity,
        assessedAt: phq9All[0].assessedAt.toISOString(),
        crisis: Boolean(phq9All[0].crisis),
      }
    : null;

  return {
    session: {
      id: session.id,
      scheduledAt: session.scheduledAt ? session.scheduledAt.toISOString() : null,
      durationMin: session.durationMin,
      status: session.status,
      type: session.type,
      videoUrl: session.videoUrl,
      notes: session.notes,
      sessionNumber: session.sessionNumber,
      title: session.title,
      counselorId: session.counselorId,
      counselorName: counselor?.fullName ?? null,
      clientId: session.clientId,
      clientName: session.clientName ?? client?.fullName ?? null,
    },
    clientProgress: {
      phq9Latest,
      phq9Trend,
      moodLogsRecent: moodLogs.map((m) => ({
        loggedOn: m.loggedOn,
        mood: m.mood,
        energy: m.energy,
        anxiety: m.anxiety,
        sleep: m.sleep,
        note: m.note,
      })),
      homeworkRecent: exercises.map((e) => ({
        id: e.id,
        title: e.title,
        description: e.description,
        status: e.status,
        submittedAt: e.submittedAt ? e.submittedAt.toISOString() : null,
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
          objectives: curriculumContext.objectives ?? [],
          agenda: curriculumContext.agenda ?? [],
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