import { and, eq, isNull, inArray, desc } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import {
  enrollments,
  treatmentCurricula,
  curriculumSessions,
  therapySessions,
  exercises,
  users,
  clientProfiles,
  phq9Assessments,
  quizAssignments,
  quizzes,
} from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';

export function clientLearning(
  db: Db,
  clientId: string,
  viewer: { id: string; role: string },
): ReturnType<typeof loadClientLearning> {
  return loadClientLearning(db, clientId, viewer);
}

async function loadClientLearning(db: Db, clientId: string, viewer: { id: string; role: string }) {
  const filters = [eq(enrollments.clientId, clientId), isNull(enrollments.deletedAt)];
  if (viewer.role === 'client' && viewer.id !== clientId) throw AppError.forbidden();
  if (viewer.role === 'therapist') filters.push(eq(enrollments.counselorId, viewer.id));
  const enrolled = await db
    .select()
    .from(enrollments)
    .where(and(...filters));
  if (viewer.role === 'therapist' && !enrolled.length) {
    const [profile] = await db
      .select()
      .from(clientProfiles)
      .where(eq(clientProfiles.userId, clientId));
    if (profile?.assignedCounselorId !== viewer.id) throw AppError.forbidden();
  }
  const ids = enrolled.map((e) => e.curriculumId);
  const [courses, lessons, appointments, assignments, identity, scores, quizRows, profileRows] =
    await Promise.all([
      ids.length
        ? db
            .select()
            .from(treatmentCurricula)
            .where(and(inArray(treatmentCurricula.id, ids), isNull(treatmentCurricula.deletedAt)))
        : [],
      ids.length
        ? db
            .select()
            .from(curriculumSessions)
            .where(
              and(
                inArray(curriculumSessions.curriculumId, ids),
                isNull(curriculumSessions.deletedAt),
              ),
            )
        : [],
      db
        .select()
        .from(therapySessions)
        .where(
          and(
            eq(therapySessions.clientId, clientId),
            isNull(therapySessions.deletedAt),
            viewer.role === 'therapist' ? eq(therapySessions.counselorId, viewer.id) : undefined,
          ),
        ),
      db
        .select()
        .from(exercises)
        .where(
          and(
            eq(exercises.clientId, clientId),
            isNull(exercises.deletedAt),
            viewer.role === 'therapist' ? eq(exercises.counselorId, viewer.id) : undefined,
          ),
        ),
      db
        .select({ id: users.id, nickname: users.nickname, uniqueCode: users.uniqueCode })
        .from(users)
        .where(eq(users.id, clientId)),
      viewer.role !== 'client'
        ? db
            .select()
            .top(1)
            .from(phq9Assessments)
            .where(and(eq(phq9Assessments.clientId, clientId), isNull(phq9Assessments.deletedAt)))
            .orderBy(desc(phq9Assessments.assessedAt))
        : [],
      db
        .select({
          id: quizAssignments.id,
          title: quizzes.title,
          courseId: quizAssignments.courseId,
          sessionNumber: quizAssignments.sessionId,
          status: quizAssignments.status,
          score: quizAssignments.score,
          maxScore: quizAssignments.maxScore,
          dueDate: quizAssignments.dueDate,
          allowLateSubmission: quizAssignments.allowLateSubmission,
        })
        .from(quizAssignments)
        .innerJoin(quizzes, eq(quizzes.id, quizAssignments.quizId))
        .where(
          and(
            eq(quizAssignments.clientId, clientId),
            isNull(quizAssignments.deletedAt),
            viewer.role === 'therapist' ? eq(quizAssignments.therapistId, viewer.id) : undefined,
          ),
        ),
      db
        .select({
          age: clientProfiles.age,
          gender: clientProfiles.gender,
          anonCode: clientProfiles.anonCode,
          totalSessions: clientProfiles.totalSessions,
        })
        .from(clientProfiles)
        .where(eq(clientProfiles.userId, clientId)),
    ]);
  return {
    client: { ...identity[0], ...profileRows[0] },
    quizzes: quizRows,
    phq9: scores[0] ? { score: scores[0].score, severity: scores[0].severity } : null,
    programs: enrolled.map((enrollment) => ({
      enrollment,
      curriculum: courses.find((c) => c.id === enrollment.curriculumId),
      sessions: lessons
        .filter((l) => l.curriculumId === enrollment.curriculumId)
        .map((l) => ({
          ...l,
          objectives: parseArray(l.objectives),
          agenda: parseArray(l.agenda),
          materials: parseArray(l.materials),
        }))
        .sort((a, b) => a.number - b.number),
      appointments: appointments
        .filter((s) => s.courseId === enrollment.curriculumId)
        .map((s) => ({ ...s, notes: viewer.role === 'client' ? null : s.notes })),
    })),
    assignments,
  };
}
function parseArray(value: string | null): unknown[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    throw AppError.validation({}, 'Học liệu có dữ liệu không hợp lệ.');
  }
}
