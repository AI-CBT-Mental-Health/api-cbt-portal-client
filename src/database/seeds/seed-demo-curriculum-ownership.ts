import { and, eq } from 'drizzle-orm';
import type { Db } from '../db.js';
import {
  treatmentCurricula,
  curriculumSessions,
  enrollments,
  therapySessions,
  quizAssignments,
  sessionReviews,
} from '../drizzle/schema.js';

export async function seedDemoCurriculumOwnership(
  db: Db,
  sourceId = 'curriculum-depression-cbt',
): Promise<void> {
  await db.transaction(async (tx) => {
    const [source] = await tx
      .select()
      .from(treatmentCurricula)
      .where(eq(treatmentCurricula.id, sourceId));
    if (!source) return;
    const enrolled = await tx
      .select()
      .from(enrollments)
      .where(eq(enrollments.curriculumId, sourceId));
    const lessons = await tx
      .select()
      .from(curriculumSessions)
      .where(eq(curriculumSessions.curriculumId, sourceId));
    const owners = [
      ...new Set(enrolled.map((e) => e.counselorId).filter((id): id is string => Boolean(id))),
    ];
    for (const ownerId of owners) {
      const id = `demo-cbt-${ownerId}`;
      const [existing] = await tx
        .select()
        .from(treatmentCurricula)
        .where(eq(treatmentCurricula.id, id));
      if (!existing) {
        await tx.insert(treatmentCurricula).values({
          ...source,
          id,
          scope: 'personal',
          authorCounselorId: ownerId,
          templateId: sourceId,
          isListing: false,
        });
        if (lessons.length)
          await tx
            .insert(curriculumSessions)
            .values(lessons.map((s) => ({ ...s, id: `cs-${id}-${s.number}`, curriculumId: id })));
      }
      for (const enrollment of enrolled.filter((e) => e.counselorId === ownerId)) {
        await tx
          .update(sessionReviews)
          .set({ curriculumId: id })
          .where(
            and(
              eq(sessionReviews.curriculumId, sourceId),
              eq(sessionReviews.clientId, enrollment.clientId),
            ),
          );
      }
      await tx
        .update(therapySessions)
        .set({ courseId: id })
        .where(
          and(eq(therapySessions.courseId, sourceId), eq(therapySessions.counselorId, ownerId)),
        );
      await tx
        .update(quizAssignments)
        .set({ courseId: id })
        .where(
          and(eq(quizAssignments.courseId, sourceId), eq(quizAssignments.therapistId, ownerId)),
        );
      await tx
        .update(enrollments)
        .set({ curriculumId: id })
        .where(and(eq(enrollments.curriculumId, sourceId), eq(enrollments.counselorId, ownerId)));
    }
  });
}
