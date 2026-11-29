import { describe, expect, it } from 'vitest';
import { appointmentResponseStatus } from '../../src/modules/therapy-sessions/application/appointmentResponse.js';

describe('appointment responses', () => {
  it('requires client confirmation before scheduling', () => {
    expect(appointmentResponseStatus('proposed', 'confirm')).toBe('scheduled');
    expect(appointmentResponseStatus('proposed', 'decline')).toBe('cancelled');
    expect(appointmentResponseStatus('scheduled', 'cancel')).toBe('cancelled');
  });
  it.each(['completed', 'cancelled', 'no-show'])(
    'rejects responses to %s appointments',
    (status) => {
      for (const action of ['confirm', 'decline', 'cancel'] as const)
        expect(() => appointmentResponseStatus(status, action)).toThrow();
    },
  );
  it('rejects stale confirmation and declining confirmed appointments', () => {
    expect(() => appointmentResponseStatus('scheduled', 'confirm')).toThrow();
    expect(() => appointmentResponseStatus('scheduled', 'decline')).toThrow();
    expect(() => appointmentResponseStatus('proposed', 'cancel')).toThrow();
  });
});
