import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import type { Db } from '../db.js';
import { curriculumSessions } from '../drizzle/schema.js';
import { encodeJson } from './json.js';

type TemplateSession = {
  number: number;
  title: string;
  description: string;
  objectives: string[];
  agenda: { item: string; minutes: number }[];
};

export async function seedDemoCurriculumSessions(
  db: Db,
  curriculumId = 'curriculum-depression-cbt',
): Promise<void> {
  const fixture = JSON.parse(
    readFileSync(new URL('./fixtures/data/curriculum-templates.json', import.meta.url), 'utf8'),
  ) as { templates: { id: string; sessions: TemplateSession[] }[] };
  const template = fixture.templates.find((t) => t.id === 'tpl-brief-cbt-depression');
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
        agenda: encodeJson(s.agenda),
        lessonPlan: `<p>${s.description}</p>`,
        materials: encodeJson([]),
      })),
    );
  });
}
