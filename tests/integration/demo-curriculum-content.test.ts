import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { ensureDatabase, closeDatabase } from './harness.js';
import { getDb } from '../../src/database/db.js';
import { curriculumSessions, treatmentCurricula } from '../../src/database/drizzle/schema.js';
import { seedDemoCurriculumSessions } from '../../src/database/seeds/seed-demo-curriculum-sessions.js';

const id = randomUUID();
describe('demo curriculum learning content', () => {
  beforeAll(async () => {
    expect(await ensureDatabase()).toBe(true);
    const db = await getDb();
    await db.insert(treatmentCurricula).values({ id, title: 'Demo CBT', sessionCount: 8 });
  });
  afterAll(async () => {
    const db = await getDb();
    await db.delete(curriculumSessions).where(eq(curriculumSessions.curriculumId, id));
    await db.delete(treatmentCurricula).where(eq(treatmentCurricula.id, id));
    await closeDatabase();
  });
  it('fills all eight lessons and preserves edited lessons on repeated seeding', async () => {
    const db = await getDb();
    await seedDemoCurriculumSessions(db, id);
    const lessons = await db
      .select()
      .from(curriculumSessions)
      .where(eq(curriculumSessions.curriculumId, id));
    expect(lessons).toHaveLength(8);
    expect(
      lessons.every(
        (s) =>
          JSON.parse(s.objectives ?? '[]').length > 0 &&
          JSON.parse(s.agenda ?? '[]').length > 0 &&
          s.lessonPlan,
      ),
    ).toBe(true);
    const first = lessons.find((s) => s.number === 1)!;
    await db
      .update(curriculumSessions)
      .set({ title: 'Therapist edited lesson' })
      .where(eq(curriculumSessions.id, first.id));
    await seedDemoCurriculumSessions(db, id);
    const again = await db
      .select()
      .from(curriculumSessions)
      .where(eq(curriculumSessions.curriculumId, id));
    expect(again).toHaveLength(8);
    expect(again.find((s) => s.number === 1)?.title).toBe('Therapist edited lesson');
  });
});
