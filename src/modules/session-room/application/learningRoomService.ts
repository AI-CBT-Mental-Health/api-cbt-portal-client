import { randomUUID } from 'node:crypto';
import { isRoomSuperseded } from './roomSupersession.js';
import { and, eq, isNull, desc } from 'drizzle-orm';
import type { Db } from '../../../database/db.js';
import {
  sessionRooms,
  sessionRecordings,
  sessionCalls,
  therapySessions,
  enrollments,
  chatThreads,
} from '../../../database/drizzle/schema.js';
import { AppError } from '../../../core/errors/AppError.js';
import { generateAlias, aliasSeedFor } from '../../chat/domain/alias.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { resolveRoomWindow, type RoomWindow } from '../domain/roomPolicy.js';

type LearningRoom = typeof sessionRooms.$inferSelect &
  RoomWindow & {
    observer: boolean;
    calls: Array<typeof sessionCalls.$inferSelect>;
    session: Pick<
      typeof therapySessions.$inferSelect,
      | 'id'
      | 'title'
      | 'scheduledAt'
      | 'status'
      | 'durationMin'
      | 'clientId'
      | 'counselorId'
      | 'courseId'
      | 'sessionNumber'
    >;
    recordings: Array<
      Pick<
        typeof sessionRecordings.$inferSelect,
        'id' | 'callId' | 'durationSeconds' | 'createdAt' | 'mime'
      >
    >;
  };

type Viewer = { id: string; role: string };

export class LearningRoomService {
  constructor(private readonly db: Db) {}

  async appointment(
    id: string,
    viewer: Viewer,
  ): Promise<{ session: typeof therapySessions.$inferSelect; observer: boolean }> {
    const [session] = await this.db
      .select()
      .from(therapySessions)
      .where(and(eq(therapySessions.id, id), isNull(therapySessions.deletedAt)));
    if (!session) throw AppError.notFound('Buổi điều trị');
    const observer = ['supervisor', 'admin'].includes(viewer.role);
    const member =
      viewer.role === 'client'
        ? session.clientId === viewer.id
        : viewer.role === 'therapist' && session.counselorId === viewer.id;
    if (!observer && !member) throw AppError.forbidden('Bạn không có quyền xem buổi này.');
    if (viewer.role === 'client' && session.courseId) {
      const [enrollment] = await this.db
        .select()
        .from(enrollments)
        .where(
          and(
            eq(enrollments.clientId, viewer.id),
            eq(enrollments.curriculumId, session.courseId),
            isNull(enrollments.deletedAt),
          ),
        );
      if (!enrollment || !['active', 'completed', 'paused', 'dropped'].includes(enrollment.status))
        throw AppError.forbidden('Bạn chưa tham gia chương trình này.');
    }
    return { session, observer };
  }

  async get(id: string, viewer: Viewer): Promise<LearningRoom> {
    const { session, observer } = await this.appointment(id, viewer);
    if (!session.clientId || !session.counselorId)
      throw AppError.forbidden('Buổi chưa có đủ người tham gia.');
    const room = await this.db.transaction(
      async (tx) => {
        const [existing] = await tx
          .select()
          .from(sessionRooms)
          .where(eq(sessionRooms.therapySessionId, id));
        if (existing) return existing;
        if (observer) throw AppError.notFound('Phiên chưa có phòng hội thoại');
        const [enrollment] = session.courseId
          ? await tx
              .select()
              .from(enrollments)
              .where(
                and(
                  eq(enrollments.clientId, session.clientId!),
                  eq(enrollments.curriculumId, session.courseId),
                  isNull(enrollments.deletedAt),
                ),
              )
          : [];
        const roomId = randomUUID();
        const threadId = randomUUID();
        await tx.insert(chatThreads).values({
          id: threadId,
          clientId: session.clientId!,
          counselorId: session.counselorId,
          kind: 'care',
          clientAlias: generateAlias(aliasSeedFor(session.clientId!, session.counselorId!)),
        });
        const value = {
          id: roomId,
          therapySessionId: id,
          enrollmentId: enrollment?.id ?? null,
          chatThreadId: threadId,
          closedAt: null,
          createdAt: new Date().toISOString(),
        };
        await tx.insert(sessionRooms).values(value);
        return value;
      },
      { isolationLevel: 'serializable' },
    );
    const superseded = !room.closedAt && (await isRoomSuperseded(this.db, session));
    const window = resolveRoomWindow(session, new Date(), !!room.closedAt || superseded);
    if (!observer && window.status === 'closed' && !room.closedAt) {
      await this.db
        .update(sessionRooms)
        .set({ closedAt: new Date().toISOString() })
        .where(eq(sessionRooms.id, room.id));
    }
    const recordings = await this.db
      .select({
        id: sessionRecordings.id,
        callId: sessionRecordings.callId,
        durationSeconds: sessionRecordings.durationSeconds,
        createdAt: sessionRecordings.createdAt,
        mime: sessionRecordings.mime,
      })
      .from(sessionRecordings)
      .where(eq(sessionRecordings.roomId, room.id))
      .orderBy(desc(sessionRecordings.createdAt));
    await new AuditService(this.db).record({
      actorId: viewer.id,
      action: 'view',
      entity: 'session_room',
      entityId: room.id,
    });
    return {
      ...room,
      ...window,
      canInteract: window.canInteract && !observer,
      observer,
      calls: await this.db
        .select()
        .from(sessionCalls)
        .where(eq(sessionCalls.roomId, room.id))
        .orderBy(desc(sessionCalls.startedAt)),
      session: {
        id: session.id,
        title: session.title,
        scheduledAt: session.scheduledAt,
        status: session.status,
        durationMin: session.durationMin,
        clientId: session.clientId,
        counselorId: session.counselorId,
        courseId: session.courseId,
        sessionNumber: session.sessionNumber,
      },
      recordings,
    };
  }
}
