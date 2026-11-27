import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createTreatmentRouter } from '../../src/modules/treatment/presentation/treatment.routes.js';
import { signAccessToken } from '../../src/modules/auth/domain/token.js';
import { NotificationService } from '../../src/modules/notifications/domain/notificationService.js';
import { eq, inArray } from 'drizzle-orm';
import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb, type Db } from '../../src/database/db.js';
import {
  users,
  treatmentCurricula,
  enrollments,
  therapySessions,
  chatThreads,
  chatSystemEvents,
  sessionRooms,
  sessionCalls,
  sessionRecordings,
  auditLogs,
} from '../../src/database/drizzle/schema.js';
import { cancelEnrollment } from '../../src/modules/treatment/application/cancelEnrollment.js';
import {
  inspectSession,
  listSessionInspections,
} from '../../src/modules/session-room/application/sessionInspection.js';

const client = randomUUID(),
  therapist = randomUUID(),
  other = randomUUID(),
  course = randomUUID(),
  enrollmentId = randomUUID();
const future = randomUUID(),
  past = randomUUID(),
  running = randomUUID(),
  unrelated = randomUUID(),
  room = randomUUID(),
  thread = randomUUID(),
  call = randomUUID(),
  recording = randomUUID();
let db: Db;
describe('course cancellation and session inspection persistence', () => {
  beforeAll(async () => {
    expect(await ensureDatabase()).toBe(true);
    db = await getDb();
    await db.insert(users).values(
      [client, therapist, other].map((id, i) => ({
        id,
        email: `${id}@test.local`,
        fullName: 'Test',
        nickname: i === 1 ? 'Inspection Therapist' : 'Inspection Client',
        uniqueCode: `@${id.slice(0, 12)}`,
        passwordHash: 'test',
        role: i === 1 ? 'therapist' : 'client',
      })),
    );
    await db.insert(treatmentCurricula).values({ id: course, title: 'Inspection Course' });
    await db.insert(enrollments).values({
      id: enrollmentId,
      clientId: client,
      counselorId: therapist,
      curriculumId: course,
      status: 'active',
    });
    await db.insert(therapySessions).values([
      {
        id: future,
        clientId: client,
        counselorId: therapist,
        courseId: course,
        status: 'scheduled',
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
      },
      {
        id: past,
        clientId: client,
        counselorId: therapist,
        courseId: course,
        status: 'completed',
        scheduledAt: new Date(Date.now() - 86400000).toISOString(),
      },
      {
        id: running,
        clientId: client,
        counselorId: therapist,
        courseId: course,
        status: 'in_progress',
        scheduledAt: new Date().toISOString(),
      },
      {
        id: unrelated,
        clientId: other,
        counselorId: therapist,
        courseId: course,
        status: 'scheduled',
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
      },
    ]);
    await db
      .insert(chatThreads)
      .values({ id: thread, clientId: client, counselorId: therapist, clientAlias: 'TestAlias' });
    await db
      .insert(sessionRooms)
      .values({ id: room, therapySessionId: past, enrollmentId, chatThreadId: thread });
    await db.insert(sessionCalls).values({
      id: call,
      roomId: room,
      startedAt: new Date(Date.now() - 86400000).toISOString(),
      endedAt: new Date(Date.now() - 86340000).toISOString(),
    });
    await db.insert(sessionRecordings).values({
      id: recording,
      roomId: room,
      callId: call,
      uploadedBy: therapist,
      mime: 'audio/webm',
      audio: Buffer.from([1, 2]),
      durationSeconds: 60,
    });
  });
  afterAll(async () => {
    if (db) {
      await db.delete(sessionRecordings).where(eq(sessionRecordings.id, recording));
      await db.delete(sessionCalls).where(eq(sessionCalls.id, call));
      await db.delete(sessionRooms).where(eq(sessionRooms.id, room));
      const threads = await db
        .select({ id: chatThreads.id })
        .from(chatThreads)
        .where(eq(chatThreads.clientId, client));
      if (threads.length) {
        await db.delete(chatSystemEvents).where(
          inArray(
            chatSystemEvents.threadId,
            threads.map((t) => t.id),
          ),
        );
        await db.delete(chatThreads).where(
          inArray(
            chatThreads.id,
            threads.map((t) => t.id),
          ),
        );
      }
      await db
        .delete(therapySessions)
        .where(inArray(therapySessions.id, [future, past, running, unrelated]));
      await db.delete(enrollments).where(eq(enrollments.id, enrollmentId));
      await db.delete(treatmentCurricula).where(eq(treatmentCurricula.id, course));
      await db.delete(auditLogs).where(inArray(auditLogs.actorId, [client, therapist, other]));
      await db.delete(users).where(inArray(users.id, [client, therapist, other]));
    }
    await closeDatabase();
  });
  it('rejects blank reasons, foreign ownership and non-observer inspection', async () => {
    await expect(cancelEnrollment(db, enrollmentId, client, '  ')).rejects.toThrow();
    await expect(cancelEnrollment(db, enrollmentId, other, 'Stop')).rejects.toThrow();
    await expect(inspectSession(db, past, { id: client, role: 'client' })).rejects.toThrow();
    await expect(
      listSessionInspections(db, { id: therapist, role: 'therapist' }, { page: 1, limit: 20 }),
    ).rejects.toThrow();
  });
  it('cancels only future scheduled appointments and saves a durable general-thread notice', async () => {
    const { LearningRoomService } =
      await import('../../src/modules/session-room/application/learningRoomService.js');
    await expect(
      new LearningRoomService(db).get(future, { id: therapist, role: 'supervisor' }),
    ).rejects.toThrow();
    const result = await cancelEnrollment(db, enrollmentId, client, '  Cần dừng điều trị  ');
    expect(result.changed).toBe(true);
    expect(result.cancelledSessionIds).toEqual([future]);
    expect(result.enrollment.cancellationReason).toBe('Cần dừng điều trị');
    expect(result.enrollment.status).toBe('dropped');
    const { SessionStudyService } =
      await import('../../src/modules/treatment/application/SessionStudyService.js');
    await expect(
      new SessionStudyService(db).assertClientEnrolled(client, course, true),
    ).resolves.toBeUndefined();
    await expect(
      new SessionStudyService(db).assertClientEnrolled(client, course),
    ).rejects.toThrow();
    const { TherapySessionService } =
      await import('../../src/modules/therapy-sessions/application/TherapySessionService.js');
    await expect(
      new TherapySessionService(db).createOne({
        clientId: client,
        counselorId: therapist,
        courseId: course,
        sessionNumber: 1,
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
      }),
    ).rejects.toThrow();
    await expect(
      new TherapySessionService(db).update(future, { status: 'scheduled' }),
    ).rejects.toThrow();
    const sessions = await db
      .select()
      .from(therapySessions)
      .where(inArray(therapySessions.id, [future, past, running, unrelated]));
    expect(sessions.find((s) => s.id === running)?.status).toBe('in_progress');
    expect(sessions.find((s) => s.id === past)?.status).toBe('completed');
    expect(sessions.find((s) => s.id === unrelated)?.status).toBe('scheduled');
    const events = await db
      .select()
      .from(chatSystemEvents)
      .where(eq(chatSystemEvents.createdBy, client));
    expect(events).toHaveLength(1);
    expect(events[0]?.threadId).not.toBe(thread);
  });
  it('is idempotent and preserves the original reason', async () => {
    const result = await cancelEnrollment(db, enrollmentId, client, 'Another reason');
    expect(result.changed).toBe(false);
    expect(result.enrollment.cancellationReason).toBe('Cần dừng điều trị');
    expect(
      await db.select().from(chatSystemEvents).where(eq(chatSystemEvents.createdBy, client)),
    ).toHaveLength(1);
  });
  it('rejects completed enrollment and reuses the durable care thread for a later cancellation', async () => {
    await db
      .update(enrollments)
      .set({ status: 'completed' })
      .where(eq(enrollments.id, enrollmentId));
    await expect(cancelEnrollment(db, enrollmentId, client, 'Not allowed')).rejects.toThrow();
    await db.update(enrollments).set({ status: 'paused' }).where(eq(enrollments.id, enrollmentId));
    const app = express();
    app.use(express.json());
    app.use('/curricula', createTreatmentRouter(db));
    const dispatch = vi
      .spyOn(NotificationService.prototype, 'dispatch')
      .mockRejectedValueOnce(new Error('offline'));
    const token = signAccessToken({
      sub: client,
      role: 'client',
      email: `${client}@test.local`,
      fullName: 'Test',
    });
    const response = await request(app)
      .post(`/curricula/enrollments/${enrollmentId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Cần dừng điều trị' });
    expect(response.status).toBe(200);
    expect(dispatch).toHaveBeenCalledTimes(1);
    await request(app)
      .post(`/curricula/enrollments/${enrollmentId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Repeat' })
      .expect(200);
    expect(dispatch).toHaveBeenCalledTimes(1);
    dispatch.mockRestore();
    const events = await db
      .select()
      .from(chatSystemEvents)
      .where(eq(chatSystemEvents.createdBy, client));
    expect(events).toHaveLength(2);
    expect(events[0]?.threadId).toBe(events[1]?.threadId);
    await expect(cancelEnrollment(db, enrollmentId, client, 'x'.repeat(2001))).rejects.toThrow();
  });
  it('supports status/date filters and returns an empty page for unknown search', async () => {
    const viewer = { id: therapist, role: 'admin' };
    const result = await listSessionInspections(db, viewer, {
      status: 'cancelled',
      from: new Date(Date.now() - 86400000).toISOString(),
      to: '2100-01-01T00:00:00Z',
      search: 'Inspection Course',
      page: 1,
      limit: 20,
    });
    expect(result.sessions).toHaveLength(1);
    const empty = await listSessionInspections(db, viewer, {
      search: randomUUID(),
      page: 1,
      limit: 20,
    });
    expect(empty.total).toBe(0);
    await expect(inspectSession(db, randomUUID(), viewer)).rejects.toThrow();
  });
  it('lists sessions with server pagination and inspects calls, recordings and reason without creating a room', async () => {
    const viewer = { id: therapist, role: 'supervisor' };
    const list = await listSessionInspections(db, viewer, {
      search: 'Inspection Course',
      page: 1,
      limit: 2,
    });
    expect(list.total).toBe(4);
    expect(list.sessions).toHaveLength(2);
    const details = await inspectSession(db, past, viewer);
    expect(details.calls).toHaveLength(1);
    expect(details.recordings[0]?.id).toBe(recording);
    expect(details.enrollment?.cancellationReason).toBe('Cần dừng điều trị');
    const empty = await inspectSession(db, future, viewer);
    expect(empty.room).toBeNull();
    expect(empty.calls).toEqual([]);
    expect(
      await db.select().from(sessionRooms).where(eq(sessionRooms.therapySessionId, future)),
    ).toHaveLength(0);
  });
});
