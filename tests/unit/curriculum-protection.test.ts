import { describe, expect, it } from 'vitest';
import {
  canReviewEnrollment,
  enrollmentBlocksDeletion,
  sessionProtectsHistory,
} from '../../src/modules/treatment/domain/curriculumProtection.js';

describe('curriculum history protection', () => {
  it.each(['active', 'paused', 'pending', 'completed'])(
    'blocks deleting %s enrollment',
    (status) => {
      expect(enrollmentBlocksDeletion({ status, progress: status === 'completed' ? 100 : 0 })).toBe(
        true,
      );
    },
  );
  it('allows cancelled participants but preserves completed history', () => {
    expect(enrollmentBlocksDeletion({ status: 'dropped', progress: 40 })).toBe(false);
    expect(enrollmentBlocksDeletion({ status: 'dropped', progress: 100 })).toBe(true);
  });
  it('protects completed and past appointments', () => {
    expect(sessionProtectsHistory({ status: 'completed', scheduledAt: null })).toBe(true);
    expect(sessionProtectsHistory({ status: 'scheduled', scheduledAt: '2020-01-01' })).toBe(true);
    expect(sessionProtectsHistory({ status: 'cancelled', scheduledAt: '2020-01-01' })).toBe(false);
  });
  it('only allows completed 100% enrollment to review its therapist', () => {
    expect(canReviewEnrollment({ status: 'completed', progress: 100, counselorId: 't1' })).toBe(
      true,
    );
    for (const status of ['active', 'pending', 'dropped', 'paused'])
      expect(canReviewEnrollment({ status, progress: 100, counselorId: 't1' })).toBe(false);
    expect(canReviewEnrollment({ status: 'completed', progress: 99, counselorId: 't1' })).toBe(
      false,
    );
    expect(canReviewEnrollment({ status: 'completed', progress: 100, counselorId: null })).toBe(
      false,
    );
  });
});
