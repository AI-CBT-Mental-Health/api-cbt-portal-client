import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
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
import { seedDemoCurriculumOwnership } from '../../src/database/seeds/seed-demo-curriculum-ownership.js';

const sourceId = randomUUID();
const client = randomUUID();
const owners: string[] = [randomUUID(), randomUUID()];
const ids = [sourceId, ...owners.map((id) => `demo-cbt-${id}`)];
const appointmentId = randomUUID();
describe('demo curriculum ownership', () => {
  beforeAll(async () => {
    expect(await ensureDatabase()).toBe(true);
    const db = await getDb();
    await db.insert(users).values(
      [client, ...owners].map((id) => ({
        id,
        email: `${id}@test.local`,
        fullName: 'Test',
        nickname: 'Test',
        uniqueCode: `@${id.slice(0, 12)}`,
        passwordHash: 'test',
        role: id === client ? 'client' : 'therapist',
      })),
    );
    await db.insert(treatmentCurricula).values({ id: sourceId, title: 'CBT', scope: 'global' });
    await db.insert(curriculumSessions).values({
      id: randomUUID(),
      curriculumId: sourceId,
      number: 1,
      title: 'Lesson',
      lessonPlan: '<p>Content</p>',
    });
    await db.insert(enrollments).values(
      owners.map((owner, i) => ({
        id: randomUUID(),
        curriculumId: sourceId,
        clientId: client,
        counselorId: owner,
        progress: i ? 100 : 62,
        status: i ? 'completed' : 'active',
      })),
    );
    await db.insert(therapySessions).values({
      id: appointmentId,
      clientId: client,
      counselorId: owners[0]!,
      courseId: sourceId,
      sessionNumber: 1,
      title: 'Appointment',
      scheduledAt: new Date().toISOString(),
      status: 'completed',
    });
  });
  afterAll(async () => {
    const db = await getDb();
    await db.delete(therapySessions).where(eq(therapySessions.id, appointmentId));
    await db.delete(enrollments).where(eq(enrollments.clientId, client));
    await db.delete(curriculumSessions).where(inArray(curriculumSessions.curriculumId, ids));
    await db.delete(treatmentCurricula).where(inArray(treatmentCurricula.id, ids));
    await db.delete(users).where(inArray(users.id, [client, ...owners]));
    await closeDatabase();
  });
  it('creates independent personal programs and preserves progress and appointment identities', async () => {
    const db = await getDb();
    await seedDemoCurriculumOwnership(db, sourceId);
    await seedDemoCurriculumOwnership(db, sourceId);
    const programs = await db
      .select()
      .from(treatmentCurricula)
      .where(inArray(treatmentCurricula.id, ids.slice(1)));
    expect(programs).toHaveLength(2);
    expect(
      programs.every((p) => p.scope === 'personal' && owners.includes(p.authorCounselorId!)),
    ).toBe(true);
    const registrations = await db
      .select()
      .from(enrollments)
      .where(eq(enrollments.clientId, client));
    expect(registrations.map((e) => e.progress).sort()).toEqual([100, 62]);
    expect(registrations.every((e) => e.curriculumId === `demo-cbt-${e.counselorId}`)).toBe(true);
    const [appointment] = await db
      .select()
      .from(therapySessions)
      .where(eq(therapySessions.id, appointmentId));
    expect(appointment?.courseId).toBe(`demo-cbt-${owners[0]}`);
    expect(appointment?.status).toBe('completed');
    const lessons = await db
      .select()
      .from(curriculumSessions)
      .where(inArray(curriculumSessions.curriculumId, ids.slice(1)));
    expect(lessons).toHaveLength(2);
    expect(lessons.every((s) => s.lessonPlan === '<p>Content</p>')).toBe(true);
  });
});
