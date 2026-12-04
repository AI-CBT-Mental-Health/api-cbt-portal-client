import { describe, expect, it } from 'vitest';

import { applyReferenceTemplate } from '../../src/modules/treatment/domain/referenceTemplate.js';
import { findProgram } from '../../src/modules/treatment/domain/cbtReference.js';

describe('system templates use sourced CBT outlines', () => {
  it.each(['depression', 'anxiety'])(
    'replaces stale %s outline without fabricated timings',
    (condition) => {
      const original = {
        id: `tpl-brief-cbt-${condition}`,
        name: 'Legacy outline',
        sessionCount: 6,
        sessionDurationMin: 50,
        sessions: [
          { number: 1, title: 'Legacy', agenda: [{ item: 'Breathing 4-7-8', minutes: 15 }] },
        ],
      };
      const result = applyReferenceTemplate(original);
      const reference = findProgram(`brief-cbt-${condition}`)!;
      expect(result.id).toBe(original.id);
      expect(result.sessionCount).toBe(8);
      expect(result.name).toBe(`${reference.title} (8 buổi)`);
      if (!('source' in result)) throw new Error('Expected a sourced system template');
      expect(result.source).toBe(reference.sourceRef);
      expect(result.sessions).toHaveLength(8);
      expect(result.sessions[0]!.objectives).toEqual(reference.sessions[0]!.objectives);
      expect(result.sessions[0]!.agenda).toEqual(
        reference.sessions[0]!.agenda.map((item) => ({ item })),
      );
      expect(result.sessionDurationMin).toBe(50);
      expect(original.sessionCount).toBe(6);
      expect(original.sessions[0]!.title).toBe('Legacy');
    },
  );

  it('keeps other templates and therapist content unchanged', () => {
    const custom = { id: 'my-anxiety-course', name: 'My course', sessions: [] };
    expect(applyReferenceTemplate(custom)).toBe(custom);
  });
});
