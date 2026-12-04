import { describe, expect, it } from 'vitest';
import type { Db } from '../../../src/database/db.js';
import { TreatmentService } from '../../../src/modules/treatment/application/TreatmentService.js';

function serviceFor(rows: unknown[]) {
  const db = { select: () => ({ from: () => ({ where: () => Promise.resolve(rows) }) }) };
  return new TreatmentService(db as unknown as Db);
}

describe('system template listing', () => {
  it('presents the sourced eight-session outline over the stale stored system row', async () => {
    const stored = {
      id: 'tpl-brief-cbt-anxiety',
      authorCounselorId: null,
      title: '6 buổi',
      sessionCount: 6,
    };
    const result = await serviceFor([stored]).listTemplates();
    expect(result[0]!.sessionCount).toBe(8);
    expect(result[0]!.title).toContain('8 buổi');
    expect(result[0]!.source).toContain('163-164');
    expect(stored.sessionCount).toBe(6);
  });

  it('preserves authored templates and unrelated system templates', async () => {
    const authored = {
      id: 'tpl-brief-cbt-anxiety',
      authorCounselorId: 'therapist-1',
      title: 'Custom',
      sessionCount: 3,
    };
    const other = { id: 'other', authorCounselorId: null, title: 'Other', sessionCount: 4 };
    expect(await serviceFor([authored, other]).listTemplates()).toEqual([authored, other]);
  });
});
