import { describe, expect, it } from 'vitest';
import {
  rubricSchema,
  reviewSchema,
  submissionSchema,
  reviewScore,
} from '../../src/modules/exercises/domain/submissionPolicy.js';

describe('exercise submission and review contracts', () => {
  it('accepts a file-only submission and rejects an empty answer', () => {
    expect(submissionSchema.safeParse({ text: '', attachments: [{ id: 'file-1' }] }).success).toBe(
      true,
    );
    expect(submissionSchema.safeParse({ text: '', attachments: [] }).success).toBe(false);
  });
  it('rejects arbitrary attachment URLs and excessive files', () => {
    expect(
      submissionSchema.safeParse({ attachments: [{ url: 'https://example.com/file' }] }).success,
    ).toBe(false);
    expect(
      submissionSchema.safeParse({ attachments: Array.from({ length: 11 }, () => ({ id: 'f' })) })
        .success,
    ).toBe(false);
  });
  it('calculates a normalized grade from the configured rubric', () => {
    expect(
      reviewScore([{ id: 'effort', label: 'Effort', maxScore: 20 }], [{ id: 'effort', score: 15 }]),
    ).toBe(75);
    expect(() =>
      reviewScore([{ id: 'effort', label: 'Effort', maxScore: 20 }], [{ id: 'effort', score: 21 }]),
    ).toThrow();
    expect(() => reviewScore([{ id: 'effort', label: 'Effort', maxScore: 20 }], [])).toThrow();
  });
  it('rejects duplicate rubric criteria and accepts an empty legacy rubric', () => {
    expect(rubricSchema.safeParse([]).success).toBe(true);
    const criterion = { id: 'effort', label: 'Effort', maxScore: 20 };
    expect(rubricSchema.safeParse([criterion]).success).toBe(true);
    expect(rubricSchema.safeParse([criterion, criterion]).success).toBe(false);
  });
  it('requires a version and validates review actions', () => {
    expect(
      reviewSchema.safeParse({ version: 1, action: 'draft', score: 50, feedback: '' }).success,
    ).toBe(true);
    expect(reviewSchema.safeParse({ version: 0, action: 'publish', score: 101 }).success).toBe(
      false,
    );
  });
});
