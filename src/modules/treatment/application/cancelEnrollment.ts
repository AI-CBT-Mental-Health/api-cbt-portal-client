import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNull, notExists, sql } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import {
  enrollments,
  therapySessions,
  sessionRooms,
  chatThreads,
  chatSystemEvents,
  treatmentCurricula,
} from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';
import { generateAlias, aliasSeedFor } from '../../chat/domain/alias.js';

/** The enrollment, affected appointments and durable notice commit together. */
export function cancelEnrollment(
  db: Db,
  id: string,
  clientId: string,
  reason: string,
): ReturnType<typeof performCancellation> {
  return performCancellation(db, id, clientId, reason);
}
async function performCancellation(db: Db, id: string, clientId: string, reason: string) {
  const trimmed = reason.trim();
  if (!trimmed || trimmed.length > 2000)
    throw AppError.validation({}, 'Nhập lý do hủy từ 1 đến 2000 ký tự.');
  return db.transaction(
    async (tx) => {
      const [enrollment] = await tx
        .select()
        .from(enrollments)
        .where(
          and(
            eq(enrollments.id, id),
            eq(enrollments.clientId, clientId),
            isNull(enrollments.deletedAt),
          ),
        );
      if (!enrollment) throw AppError.notFound('Chương trình');
      if (enrollment.status === 'dropped')
        return { enrollment, changed: false, cancelledSessionIds: [] as string[] };
      if (!['active', 'paused'].includes(enrollment.status))
        throw AppError.conflict('Chỉ có thể hủy chương trình đang học hoặc tạm dừng.');
      const now = new Date().toISOString();
      const [updated] = await tx
        .update(enrollments)
        .set({
          status: 'dropped',
          cancellationReason: trimmed,
          cancelledAt: now,
          cancelledBy: clientId,
          updatedAt: now,
        })
        .where(and(eq(enrollments.id, id), inArray(enrollments.status, ['active', 'paused'])))
        .output();
      if (!updated)
        throw AppError.conflict('Trạng thái chương trình vừa thay đổi. Vui lòng tải lại.');
      const cancelled = await tx
        .update(therapySessions)
        .set({ status: 'cancelled', updatedAt: now })
        .where(
          and(
            eq(therapySessions.clientId, clientId),
            eq(therapySessions.courseId, enrollment.curriculumId),
            enrollment.counselorId
              ? eq(therapySessions.counselorId, enrollment.counselorId)
              : isNull(therapySessions.counselorId),
            eq(therapySessions.status, 'scheduled'),
            gte(therapySessions.scheduledAt, now),
            isNull(therapySessions.deletedAt),
          ),
        )
        .output();
      const cancelledSessionIds = cancelled.map((s) => s.id);
      if (cancelledSessionIds.length)
        await tx
          .update(sessionRooms)
          .set({ closedAt: now })
          .where(inArray(sessionRooms.therapySessionId, cancelledSessionIds));
      if (enrollment.counselorId) {
        // A course notice belongs to the general care thread, never a session thread.
        const [existing] = await tx
          .select()
          .from(chatThreads)
          .where(
            and(
              eq(chatThreads.clientId, clientId),
              eq(chatThreads.counselorId, enrollment.counselorId),
              eq(chatThreads.kind, 'care'),
              isNull(chatThreads.deletedAt),
              isNull(chatThreads.archivedAt),
              notExists(
                tx
                  .select({ id: sessionRooms.id })
                  .from(sessionRooms)
                  .where(eq(sessionRooms.chatThreadId, chatThreads.id)),
              ),
            ),
          )
          .orderBy(desc(chatThreads.createdAt));
        const threadId = existing?.id ?? randomUUID();
        if (!existing)
          await tx.insert(chatThreads).values({
            id: threadId,
            clientId,
            counselorId: enrollment.counselorId,
            kind: 'care',
            clientAlias: generateAlias(aliasSeedFor(clientId, enrollment.counselorId)),
          });
        const [course] = await tx
          .select({ title: treatmentCurricula.title })
          .from(treatmentCurricula)
          .where(eq(treatmentCurricula.id, enrollment.curriculumId));
        await tx.insert(chatSystemEvents).values({
          id: randomUUID(),
          threadId,
          kind: 'curriculum',
          title: `Khách hàng đã hủy: ${course?.title || 'Chương trình'}`.slice(0, 255),
          linkTarget: `/therapist/clients/${encodeURIComponent(clientId)}/courses/${encodeURIComponent(enrollment.curriculumId)}`,
          createdBy: clientId,
          createdAt: now,
          updatedAt: now,
        });
        await tx
          .update(chatThreads)
          .set({
            lastMessageAt: now,
            updatedAt: now,
            counselorUnreadCount: sql`${chatThreads.counselorUnreadCount} + 1`,
          })
          .where(eq(chatThreads.id, threadId));
      }
      return { enrollment: updated, changed: true, cancelledSessionIds };
    },
    { isolationLevel: 'serializable' },
  );
}
