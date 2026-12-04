import { findProgram } from '../../modules/treatment/domain/cbtReference.js';
import { eq } from 'drizzle-orm';
import type { Db } from '../db.js';
import { curriculumSessions } from '../drizzle/schema.js';
import { encodeJson } from './json.js';

export async function seedDemoCurriculumSessions(
  db: Db,
  curriculumId = 'curriculum-depression-cbt',
): Promise<void> {
  const template = findProgram('brief-cbt-depression');
  if (!template) throw new Error('Missing depression CBT seed template');
  await db.transaction(async (tx) => {
    const existing = await tx
      .select({ number: curriculumSessions.number })
      .from(curriculumSessions)
      .where(eq(curriculumSessions.curriculumId, curriculumId));
    const missing = template.sessions.filter((s) => !existing.some((e) => e.number === s.number));
    if (!missing.length) return;
    await tx.insert(curriculumSessions).values(
      missing.map((s) => ({
        id: `cs-${curriculumId}-${s.number}`,
        curriculumId,
        number: s.number,
        title: s.title,
        durationMin: 50,
        objectives: encodeJson(s.objectives),
        agenda: encodeJson(s.agenda.map((item) => ({ item }))),
        lessonPlan: `<p>${s.objectives.join('; ')}</p>`,
        materials: encodeJson([]),
      })),
    );
  });
}
