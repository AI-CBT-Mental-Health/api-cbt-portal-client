import { and, eq, isNull, inArray } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import {
  enrollments,
  treatmentCurricula,
  curriculumSessions,
  therapySessions,
  exercises,
  users,
  clientProfiles,
} from '../../../database/drizzle/schema.js';
import { enrollmentProgressPercent, enrollmentStatusAfterProgress } from '../../treatment/domain/curriculum.js';
import { parseMaterials } from '../../treatment/domain/sessionContent.js';
import { parseWorksheetSnapshot } from '../../exercises/domain/worksheetAssignment.js';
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
  const [courses, lessons, appointments, assignments, identity, profileRows] =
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
  const cancellerIds = [
    ...new Set(enrolled.map((row) => row.cancelledBy).filter((id): id is string => !!id)),
  ];
  /**
   * Tham vấn viên phụ trách từng chương trình: ưu tiên người ghi danh
   * (`enrollments.counselorId`), fallback tác giả chương trình. Trả kèm
   * danh tính hiển thị (biệt danh + `@mã`) và avatar để thẻ chương trình
   * phía client cho biết ai đang đồng hành — trước đây chỉ có tên chương
   * trình nên client không biết tham vấn viên nào phụ trách.
   */
  const counselorIds = [
    ...new Set(
      enrolled
        .map((row) => row.counselorId ?? courses.find((c) => c.id === row.curriculumId)?.authorCounselorId)
        .filter((id): id is string => !!id),
    ),
  ];
  const [cancellers, counselors] = await Promise.all([
    cancellerIds.length
      ? db
          .select({ id: users.id, nickname: users.nickname, uniqueCode: users.uniqueCode })
          .from(users)
          .where(inArray(users.id, cancellerIds))
      : Promise.resolve([]),
    counselorIds.length
      ? db
          .select({
            id: users.id,
            nickname: users.nickname,
            uniqueCode: users.uniqueCode,
            avatar: users.avatar,
          })
          .from(users)
          .where(inArray(users.id, counselorIds))
      : Promise.resolve([]),
  ]);
  return {
    client: { ...identity[0], ...profileRows[0] },
    programs: enrolled.map((enrollment) => {
      const currentNumbers = new Set(lessons
        .filter((lesson) => lesson.curriculumId === enrollment.curriculumId)
        .map((lesson) => lesson.number));
      const completedNumbers = new Set(appointments.filter((appointment) =>
        appointment.courseId === enrollment.curriculumId &&
        appointment.status === 'completed' && appointment.sessionNumber != null &&
        currentNumbers.has(appointment.sessionNumber),
      ).map((appointment) => appointment.sessionNumber));
      const progress = currentNumbers.size === 0 ? 0
        : enrollmentProgressPercent(currentNumbers.size, completedNumbers.size);
      const curriculum = courses.find((c) => c.id === enrollment.curriculumId);
      const counselorId = enrollment.counselorId ?? curriculum?.authorCounselorId ?? null;
      const counselor = counselorId
        ? counselors.find((user) => user.id === counselorId) ?? null
        : null;
      return ({
      counselor: counselor
        ? {
            id: counselor.id,
            nickname: counselor.nickname,
            uniqueCode: counselor.uniqueCode,
            avatar: counselor.avatar,
          }
        : null,
      enrollment: {
        ...enrollment,
        progress,
        status: ['active', 'completed'].includes(enrollment.status)
          ? enrollmentStatusAfterProgress(enrollment.status, progress) : enrollment.status,
        cancelledByName:
          cancellers.find((user) => user.id === enrollment.cancelledBy)?.nickname ?? null,
        cancelledByUniqueCode:
          cancellers.find((user) => user.id === enrollment.cancelledBy)?.uniqueCode ?? null,
      },
      curriculum,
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
      });
    }),
    assignments: assignments.map((assignment) => ({
      ...assignment,
      materials: parseMaterials(assignment.materials),
      // Ảnh chụp worksheet đã parse — FE dựng form có cấu trúc từ đây.
      worksheetSnapshot: parseWorksheetSnapshot(assignment.worksheetSnapshot),
    })),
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
