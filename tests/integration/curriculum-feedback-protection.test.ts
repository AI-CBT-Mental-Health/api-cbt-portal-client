import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import {
  users,
  treatmentCurricula,
  curriculumSessions,
  enrollments,
  therapySessions,
} from '../../src/database/drizzle/schema.js';
import { clientLearning } from '../../src/modules/session-room/application/clientLearning.js';
import { TreatmentService } from '../../src/modules/treatment/application/TreatmentService.js';
import { CurriculumFeedbackService } from '../../src/modules/treatment/application/CurriculumFeedbackService.js';

const therapist = randomUUID(),
  client = randomUUID(),
  course = randomUUID(),
  enrollment = randomUUID(),
  session = randomUUID();
describe('client feedback and durable curriculum history', () => {
  beforeAll(async () => {
    expect(await ensureDatabase()).toBe(true);
    const db = await getDb();
    await db.insert(users).values(
      [therapist, client].map((id) => ({
        id,
        email: `${id}@test.local`,
        fullName: 'Test',
        nickname: 'Test',
        uniqueCode: `@${id.slice(0, 12)}`,
        passwordHash: 'test',
        role: id === client ? 'client' : 'therapist',
      })),
    );
    await db
      .insert(treatmentCurricula)
      .values({ id: course, title: 'CBT', authorCounselorId: therapist, sessionDurationMin: 50 });
    await db.insert(curriculumSessions).values({
      id: session,
      curriculumId: course,
      number: 1,
      title: 'Original',
      durationMin: 50,
      objectives: '[]',
      agenda: '[]',
      materials: '[]',
    });
    await db.insert(enrollments).values({
      id: enrollment,
      curriculumId: course,
      clientId: client,
      counselorId: therapist,
      status: 'active',
      progress: 50,
    });
    await db.insert(therapySessions).values({
      id: randomUUID(),
      courseId: course,
      sessionNumber: 1,
      clientId: client,
      counselorId: therapist,
      status: 'completed',
      scheduledAt: new Date().toISOString(),
    });
  });
  afterAll(async () => {
    const db = await getDb();
    await db.delete(therapySessions).where(eq(therapySessions.courseId, course));
    await db.delete(enrollments).where(eq(enrollments.id, enrollment));
    await db.delete(curriculumSessions).where(eq(curriculumSessions.curriculumId, course));
    await db.delete(treatmentCurricula).where(eq(treatmentCurricula.id, course));
    await db.delete(users).where(inArray(users.id, [client, therapist]));
    await closeDatabase();
  });
  it('reopens a completed course when adding an unfinished session', async () => {
    const db = await getDb();
    await db.update(enrollments).set({ status: 'completed', progress: 100 }).where(eq(enrollments.id, enrollment));
    const service = new TreatmentService(db);
    await service.updateCurriculum(course, { sessions: [
      { number: 1, title: 'Original', durationMin: 50 },
      { number: 2, title: 'New intervention', durationMin: 50, moduleIds: ['provider-m04'] },
    ] }, { id: therapist, role: 'therapist' });
    const [updated] = await db.select().from(enrollments).where(eq(enrollments.id, enrollment));
    expect(updated).toMatchObject({ progress: 50, status: 'active' });
    // Older rows may still contain cached 100% from before outline changes.
    await db.update(enrollments).set({ progress: 100, status: 'completed' }).where(eq(enrollments.id, enrollment));
    const learning = await clientLearning(db, client, { id: therapist, role: 'therapist' });
    expect(learning.programs.find((program) => program.enrollment.id === enrollment)?.enrollment)
      .toMatchObject({ progress: 50, status: 'active' });
    await db.update(enrollments).set({ progress: 50, status: 'active' }).where(eq(enrollments.id, enrollment));
  });
  it('enforces eligibility, one review per enrollment, immutable sessions and enrollment-aware deletion', async () => {
    const db = await getDb(),
      service = new TreatmentService(db),
      feedback = new CurriculumFeedbackService(db),
      actor = { id: therapist, role: 'therapist' };
    const listed = await service.listCurricula({ mine: true, actorId: therapist, limit: 100 });
    expect(listed.curricula.find((item) => item.id === course)?.sessions[0]).toMatchObject({ number: 1, locked: true });
    await expect(feedback.submit(course, client, 5, 'Review')).rejects.toThrow();
    await expect(feedback.submit(course, therapist, 5, 'Review')).rejects.toThrow();
    await expect(service.softDeleteCurriculum(course, actor)).rejects.toThrow();
    await expect(service.updateCurriculum(course, { sessions: [] }, actor)).rejects.toThrow();
    await expect(
      service.updateCurriculum(course, { sessions: [{ number: 1, title: 'Changed' }] }, actor),
    ).rejects.toThrow();
    await service.updateCurriculum(
      course,
      { title: 'Updated', sessions: [
        { number: 1, title: 'Original', durationMin: 50, moduleIds: [] },
        { number: 2, title: 'New intervention', durationMin: 50, moduleIds: ['provider-m04'] },
      ] }, 
      actor,
    );
    const [preserved] = await db
      .select()
      .from(curriculumSessions)
      .where(eq(curriculumSessions.id, session));
    expect(preserved?.title).toBe('Original');
    await db
      .update(enrollments)
      .set({ status: 'completed', progress: 100 })
      .where(eq(enrollments.id, enrollment));
    await feedback.submit(course, client, 5, 'Helpful therapist');
    await feedback.submit(course, client, 4, 'Updated review');
    const data = await feedback.list(course, client);
    expect(data.reviews).toHaveLength(1);
    expect(data.reviews[0]?.comment).toBe('Updated review');
    expect(data.eligible).toBe(true);
    await expect(service.softDeleteCurriculum(course, actor)).rejects.toThrow();
    await db
      .update(enrollments)
      .set({ status: 'dropped', progress: 50 })
      .where(eq(enrollments.id, enrollment));
    await service.softDeleteCurriculum(course, actor);
    const [archived] = await db
      .select()
      .from(treatmentCurricula)
      .where(eq(treatmentCurricula.id, course));
    expect(archived?.deletedAt).toBeTruthy();
    const [history] = await db
      .select()
      .from(curriculumSessions)
      .where(eq(curriculumSessions.id, session));
    expect(history).toBeTruthy();
  });
});
