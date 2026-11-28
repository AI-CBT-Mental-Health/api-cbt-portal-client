import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb, type Db } from '../../src/database/db.js';
import {
  users,
  treatmentCurricula,
  therapySessions,
  sessionRooms,
  sessionCalls,
  chatThreads,
  auditLogs,
} from '../../src/database/drizzle/schema.js';
import { LearningRoomService } from '../../src/modules/session-room/application/learningRoomService.js';
import { ChatService } from '../../src/modules/chat/domain/chatService.js';
import { trackSessionCall } from '../../src/modules/session-room/application/sessionCallService.js';
import { isRoomSuperseded } from '../../src/modules/session-room/application/roomSupersession.js';
import { clientLearning } from '../../src/modules/session-room/application/clientLearning.js';
import express from 'express';
import request from 'supertest';
import { createSessionRoomRouter } from '../../src/modules/session-room/presentation/session-room.routes.js';
import { signAccessToken } from '../../src/modules/auth/domain/token.js';

const clientId = randomUUID();
const therapistId = randomUUID();
const sessionId = randomUUID();
let db: Db;
let threadId: string;
describe('learning room persistence and chat permissions', () => {
  beforeAll(async () => {
    expect(await ensureDatabase()).toBe(true);
    db = await getDb();
    await db.insert(users).values([
      {
        id: clientId,
        email: `${clientId}@test.local`,
        fullName: 'Test',
        nickname: 'Client',
        uniqueCode: `@${clientId.slice(0, 12)}`,
        passwordHash: 'test',
        role: 'client',
      },
      {
        id: therapistId,
        email: `${therapistId}@test.local`,
        fullName: 'Test',
        nickname: 'Therapist',
        uniqueCode: `@${therapistId.slice(0, 12)}`,
        passwordHash: 'test',
        role: 'therapist',
      },
    ]);
    await db.insert(therapySessions).values({
      id: sessionId,
      clientId,
      counselorId: therapistId,
      scheduledAt: new Date(Date.now() - 60000).toISOString(),
      durationMin: 50,
      status: 'scheduled',
    });
  });
  afterAll(async () => {
    if (db) {
      const rooms = await db
        .select()
        .from(sessionRooms)
        .where(eq(sessionRooms.therapySessionId, sessionId));
      if (rooms.length)
        await db.delete(sessionCalls).where(
          inArray(
            sessionCalls.roomId,
            rooms.map((room) => room.id),
          ),
        );
      await db.delete(sessionRooms).where(eq(sessionRooms.therapySessionId, sessionId));
      if (threadId) await db.delete(chatThreads).where(eq(chatThreads.id, threadId));
      await db.delete(therapySessions).where(eq(therapySessions.id, sessionId));
      await db.delete(auditLogs).where(inArray(auditLogs.actorId, [clientId, therapistId]));
      await db.delete(users).where(inArray(users.id, [clientId, therapistId]));
    }
    await closeDatabase();
  });
  it('creates exactly one isolated thread and lets both participants join', async () => {
    const service = new LearningRoomService(db);
    const first = await service.get(sessionId, { id: therapistId, role: 'therapist' });
    threadId = first.chatThreadId;
    const second = await service.get(sessionId, { id: clientId, role: 'client' });
    expect(second.id).toBe(first.id);
    expect(second.canInteract).toBe(true);
    const inbox = await new ChatService(db).listThreads(clientId, 'client');
    expect(inbox.threads.some((t) => t.id === threadId)).toBe(false);
    await expect(new ChatService(db).assertCanMessage(threadId, clientId)).resolves.toMatchObject({
      id: threadId,
      encryptionMode: 'plaintext',
    });
    await expect(new ChatService(db).isLearningThread(threadId)).resolves.toBe(true);
  });
  it('closes older rooms after a later lesson completes, while allowing newly scheduled follow-ups', async () => {
    const courseId = randomUUID();
    const laterId = randomUUID();
    const start = new Date(Date.now() - 120000).toISOString();
    await db
      .insert(treatmentCurricula)
      .values({ id: courseId, title: 'Room sequence', sessionCount: 3 });
    try {
      await db
        .update(therapySessions)
        .set({ courseId, sessionNumber: 2, scheduledAt: start })
        .where(eq(therapySessions.id, sessionId));
      await db.insert(therapySessions).values({
        id: laterId,
        clientId,
        counselorId: therapistId,
        courseId,
        sessionNumber: 3,
        scheduledAt: new Date(Date.now() - 60000).toISOString(),
        durationMin: 50,
        status: 'completed',
      });
      await expect(new ChatService(db).assertCanMessage(threadId, clientId)).rejects.toMatchObject({
        status: 403,
      });
      const room = await new LearningRoomService(db).get(sessionId, {
        id: therapistId,
        role: 'therapist',
      });
      expect(room.canInteract).toBe(false);
      expect(room.status).toBe('closed');
      const [session] = await db
        .select()
        .from(therapySessions)
        .where(eq(therapySessions.id, sessionId));
      expect(
        await isRoomSuperseded(db, { ...session, scheduledAt: new Date().toISOString() }),
      ).toBe(false);
      expect(await isRoomSuperseded(db, { ...session, counselorId: 'different-therapist' })).toBe(
        false,
      );
    } finally {
      await db
        .update(therapySessions)
        .set({ courseId: null, sessionNumber: null })
        .where(eq(therapySessions.id, sessionId));
      await db
        .update(sessionRooms)
        .set({ closedAt: null })
        .where(eq(sessionRooms.therapySessionId, sessionId));
      await db.delete(therapySessions).where(eq(therapySessions.id, laterId));
      await db.delete(treatmentCurricula).where(eq(treatmentCurricula.id, courseId));
    }
  });
  it('rejects outsiders and gives supervisors read-only access', async () => {
    const service = new LearningRoomService(db);
    await expect(service.get(sessionId, { id: 'outsider', role: 'client' })).rejects.toMatchObject({
      status: 403,
    });
    const room = await service.get(sessionId, { id: therapistId, role: 'supervisor' });
    expect(room.canInteract).toBe(false);
  });
  it('uploads and replays a call recording through authenticated routes', async () => {
    const app = express();
    app.use(express.json());
    app.use('/sessions', createSessionRoomRouter(db));
    const token = signAccessToken({
      sub: clientId,
      role: 'client',
      email: `${clientId}@test.local`,
      fullName: 'Test',
    });
    const callId = randomUUID();
    await trackSessionCall(db, threadId, callId, 'call:invite');
    await db
      .update(sessionCalls)
      .set({ startedAt: new Date(Date.now() - 120 * 60000).toISOString() })
      .where(eq(sessionCalls.id, callId));
    const uploaded = await request(app)
      .post(`/sessions/${sessionId}/recordings`)
      .set('Authorization', `Bearer ${token}`)
      .field('callId', callId)
      .field('durationSeconds', '2')
      .attach('file', Buffer.from('test-audio'), {
        filename: 'call.webm',
        contentType: 'audio/webm',
      });
    expect(uploaded.status).toBe(201);
    const recordingId = (uploaded.body as { id: string }).id;
    const replay = await request(app)
      .get(`/sessions/${sessionId}/recordings/${recordingId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(replay.status).toBe(200);
    expect(replay.headers['content-type']).toContain('audio/webm');
    const { sessionRecordings } = await import('../../src/database/drizzle/schema.js');
    await db.delete(sessionRecordings).where(eq(sessionRecordings.id, recordingId));
    await db.delete(sessionCalls).where(eq(sessionCalls.id, callId));
    await expect(
      clientLearning(db, clientId, { id: 'outsider', role: 'client' }),
    ).rejects.toMatchObject({ status: 403 });
    const learning = await clientLearning(db, clientId, { id: clientId, role: 'client' });
    expect(learning.client.id).toBe(clientId);
  });
  it('tracks isolated call lifetime and ignores general inbox calls', async () => {
    const callId = randomUUID();
    const deadline = await trackSessionCall(db, threadId, callId, 'call:invite');
    expect(deadline).toBeNull();
    await trackSessionCall(db, threadId, callId, 'call:invite');
    const calls = await db.select().from(sessionCalls).where(eq(sessionCalls.id, callId));
    expect(calls).toHaveLength(1);
    await trackSessionCall(db, threadId, callId, 'call:end');
    const [ended] = await db.select().from(sessionCalls).where(eq(sessionCalls.id, callId));
    expect(ended?.endedAt).toBeTruthy();
    expect(await trackSessionCall(db, 'general', randomUUID(), 'call:invite')).toBeNull();
    await db.delete(sessionCalls).where(eq(sessionCalls.id, callId));
  });
  it('allows both participants to work after the planned end without closing the room', async () => {
    await db
      .update(therapySessions)
      .set({ scheduledAt: new Date(Date.now() - 120 * 60000).toISOString() })
      .where(eq(therapySessions.id, sessionId));
    const service = new LearningRoomService(db);
    for (const actor of [
      { id: clientId, role: 'client' as const },
      { id: therapistId, role: 'therapist' as const },
    ]) {
      expect(await service.get(sessionId, actor)).toMatchObject({
        canInteract: true,
        status: 'open',
        closesAt: null,
      });
      await expect(new ChatService(db).assertCanMessage(threadId, actor.id)).resolves.toBeTruthy();
    }
    const [room] = await db
      .select()
      .from(sessionRooms)
      .where(eq(sessionRooms.therapySessionId, sessionId));
    expect(room).toBeDefined();
    expect(room?.closedAt).toBeNull();
  });
  it('blocks chat at completion while preserving history access', async () => {
    await db
      .update(therapySessions)
      .set({ status: 'completed' })
      .where(eq(therapySessions.id, sessionId));
    await expect(new ChatService(db).assertCanMessage(threadId, clientId)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      new ChatService(db).assertCanRead(threadId, clientId, 'client'),
    ).resolves.toBeTruthy();
    const room = await new LearningRoomService(db).get(sessionId, { id: clientId, role: 'client' });
    expect(room.status).toBe('closed');
  });
});
