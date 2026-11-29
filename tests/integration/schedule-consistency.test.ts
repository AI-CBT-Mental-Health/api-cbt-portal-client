import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { eq, inArray } from 'drizzle-orm';
import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb, type Db } from '../../src/database/db.js';
import {
  users,
  therapySessions,
  auditLogs,
  treatmentCurricula,
  curriculumSessions,
  enrollments,
  learningProgress,
} from '../../src/database/drizzle/schema.js';
import { createTherapySessionsRouter } from '../../src/modules/therapy-sessions/presentation/sessions.routes.js';
import { signAccessToken, type AccessTokenPayload } from '../../src/modules/auth/domain/token.js';
import { errorHandler } from '../../src/core/errors/errorHandler.js';

import { learningProgressRouter } from '../../src/modules/session-room/presentation/learningProgress.routes.js';
import { TreatmentService } from '../../src/modules/treatment/application/TreatmentService.js';

const client = randomUUID();
const therapist = randomUUID();
const stranger = randomUUID();
const ids = Array.from({ length: 205 }, () => randomUUID());
let db: Db;
let app: express.Express;
const auth = (sub: string, role: AccessTokenPayload['role']) =>
  `Bearer ${signAccessToken({ sub, role, email: `${sub}@test.local`, fullName: 'Test' })}`;
describe('schedule pagination and therapist authority', () => {
  beforeAll(async () => {
    expect(await ensureDatabase()).toBe(true);
    db = await getDb();
    await db
      .insert(users)
      .values(
        [client, therapist, stranger].map((id, index) => ({
          id,
          email: `${id}@test.local`,
          fullName: 'Test',
          nickname: 'Test',
          uniqueCode: `@${id.slice(0, 12)}`,
          passwordHash: 'test',
          role: index ? 'therapist' : 'client',
        })),
      );
    for (let offset = 0; offset < ids.length; offset += 50) {
      await db
        .insert(therapySessions)
        .values(
          ids
            .slice(offset, offset + 50)
            .map((id) => ({
              id,
              clientId: client,
              counselorId: therapist,
              scheduledAt: '2026-12-20T09:00:00.000Z',
              status: 'scheduled',
            })),
        );
    }
    app = express();
    app.use(express.json());
    app.use('/schedule', createTherapySessionsRouter(db));
    app.use(errorHandler);
  });
  afterAll(async () => {
    if (db) {
      await db.delete(auditLogs).where(inArray(auditLogs.actorId, [client, therapist, stranger]));
      await db.delete(therapySessions).where(eq(therapySessions.counselorId, therapist));
      await db.delete(users).where(inArray(users.id, [client, therapist, stranger]));
    }
    await closeDatabase();
  });
  it('returns every session across pages even with identical timestamps', async () => {
    const seen: string[] = [];
    let cursor = {};
    for (let page = 0; page < 4; page++) {
      const response = await request(app)
        .get('/schedule/sessions')
        .set('Authorization', auth(therapist, 'therapist'))
        .query({ from: '2026-12-19T17:00:00.000Z', to: '2026-12-20T16:59:59.999Z', ...cursor });
      expect(response.status).toBe(200);
      seen.push(...response.body.sessions.map((s: { id: string }) => s.id));
      if (!response.body.nextCursor) break;
      cursor = response.body.nextCursor;
    }
    expect(new Set(seen).size).toBe(205);
    expect(seen).toHaveLength(205);
    const hidden = await request(app)
      .get('/schedule/sessions')
      .set('Authorization', auth(stranger, 'therapist'))
      .query({ counselorId: therapist });
    expect(hidden.body.sessions).toEqual([]);
  });
  it('keeps material progress separate and counts duplicate completed lessons once', async () => {
    const courseId = randomUUID();
    const lessonId = randomUUID();
    const enrollmentId = randomUUID();
    const extraId = randomUUID();
    const progressApp = express();
    progressApp.use(express.json());
    progressApp.use('/sessions', learningProgressRouter(db));
    progressApp.use(errorHandler);
    try {
      await db
        .insert(treatmentCurricula)
        .values({ id: courseId, title: 'Progress isolation', sessionCount: 2 });
      await db
        .insert(curriculumSessions)
        .values({
          id: lessonId,
          curriculumId: courseId,
          number: 1,
          title: 'Lesson',
          materials: JSON.stringify([{ id: 'video-one', url: 'https://example.com/video.mp4' }]),
        });
      await db
        .insert(enrollments)
        .values({
          id: enrollmentId,
          clientId: client,
          counselorId: therapist,
          curriculumId: courseId,
        });
      await db
        .update(therapySessions)
        .set({ courseId, sessionNumber: 1 })
        .where(eq(therapySessions.id, ids[1]));
      const progressUrl = `/sessions/progress/${courseId}/1`;
      expect(
        (
          await request(progressApp)
            .put(progressUrl)
            .set('Authorization', auth(client, 'client'))
            .send({ materialId: 'video-one', position: 42, viewed: true })
        ).status,
      ).toBe(200);
      const loaded = await request(progressApp)
        .get(progressUrl)
        .set('Authorization', auth(client, 'client'));
      expect(loaded.body.materials[0]).toMatchObject({ position: 42, viewed: 1 });
      const [session] = await db
        .select()
        .from(therapySessions)
        .where(eq(therapySessions.id, ids[1]));
      expect(session?.status).toBe('scheduled');
      expect(
        (
          await request(progressApp)
            .get(progressUrl)
            .set('Authorization', auth(stranger, 'therapist'))
        ).status,
      ).toBe(403);
      await db
        .update(therapySessions)
        .set({ status: 'completed' })
        .where(eq(therapySessions.id, ids[1]));
      await db
        .insert(therapySessions)
        .values({
          id: extraId,
          clientId: client,
          counselorId: therapist,
          courseId,
          sessionNumber: 1,
          scheduledAt: '2026-12-21T09:00:00Z',
          status: 'completed',
        });
      await db
        .insert(curriculumSessions)
        .values({ id: `${lessonId}-2`, curriculumId: courseId, number: 2, title: 'Second lesson' });
      expect(
        await new TreatmentService(db).recomputeEnrollmentProgress({
          clientId: client,
          curriculumId: courseId,
        }),
      ).toBe(50);
    } finally {
      await db.delete(learningProgress).where(eq(learningProgress.courseId, courseId));
      await db.delete(therapySessions).where(eq(therapySessions.id, extraId));
      await db
        .update(therapySessions)
        .set({ courseId: null, sessionNumber: null })
        .where(eq(therapySessions.id, ids[1]));
      await db.delete(enrollments).where(eq(enrollments.id, enrollmentId));
      await db.delete(curriculumSessions).where(eq(curriculumSessions.curriculumId, courseId));
      await db.delete(treatmentCurricula).where(eq(treatmentCurricula.id, courseId));
    }
  });
  it('only lets the assigned therapist complete, and prevents reopening', async () => {
    const url = `/schedule/sessions/${ids[0]}`;
    expect(
      (
        await request(app)
          .patch(url)
          .set('Authorization', auth(client, 'client'))
          .send({ status: 'completed' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(url)
          .set('Authorization', auth(stranger, 'therapist'))
          .send({ status: 'completed' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(url)
          .set('Authorization', auth(therapist, 'therapist'))
          .send({ status: 'completed' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch(url)
          .set('Authorization', auth(therapist, 'therapist'))
          .send({ status: 'completed' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch(url)
          .set('Authorization', auth(therapist, 'therapist'))
          .send({ status: 'scheduled' })
      ).status,
    ).toBe(422);
    expect(
      (
        await request(app)
          .patch(url)
          .set('Authorization', auth(therapist, 'therapist'))
          .send({ sessionNumber: null })
      ).status,
    ).toBe(422);
    const [completed] = await db
      .select()
      .from(therapySessions)
      .where(eq(therapySessions.id, ids[0]));
    expect(completed?.completedBy).toBe(therapist);
    expect(completed?.completedAt).toBeTruthy();
  });
});
