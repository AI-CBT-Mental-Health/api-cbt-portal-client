import { describe, expect, it } from 'vitest';
import { assertCanCreateRequest } from '../../src/modules/connection-requests/domain/connectionRequestService.js';
const now = Date.parse('2026-11-28T12:00:00Z');
const base = {
  clientId: 'c',
  counselorId: 't',
  currentPendingCount: 0,
  currentAssignedCounselorId: null,
  now,
};
const declined = {
  status: 'declined',
  origin: 'client',
  createdAt: '2026-11-20T12:00:00Z',
  respondedAt: '2026-11-27T12:00:00Z',
};
describe('connection request eligibility', () => {
  it.each(['pending', 'awaiting_client', 'approved', 'accepted'])(
    'blocks duplicate %s requests',
    (status) => {
      expect(
        assertCanCreateRequest({
          ...base,
          existingRequests: [{ status, createdAt: declined.createdAt }],
        }),
      ).not.toBeNull();
    },
  );
  it('blocks current assigned counselor', () =>
    expect(assertCanCreateRequest({ ...base, currentAssignedCounselorId: 't' })).not.toBeNull());
  it('allows retry at the exact 24h boundary', () =>
    expect(assertCanCreateRequest({ ...base, existingRequests: [declined] })).toBeNull());
  it('blocks retry before 24h', () =>
    expect(
      assertCanCreateRequest({ ...base, now: now - 1, existingRequests: [declined] }),
    ).not.toBeNull());
  it('allows second retry but blocks after three declines', () => {
    expect(assertCanCreateRequest({ ...base, existingRequests: [declined, declined] })).toBeNull();
    expect(
      assertCanCreateRequest({ ...base, existingRequests: [declined, declined, declined] }),
    ).not.toBeNull();
  });
});
