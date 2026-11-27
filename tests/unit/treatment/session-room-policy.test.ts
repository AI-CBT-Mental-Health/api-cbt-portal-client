import { describe, expect, it } from 'vitest';
import { resolveRoomWindow } from '../../../src/modules/session-room/domain/roomPolicy.js';

const session = { status: 'scheduled', scheduledAt: '2026-11-27T08:00:00.000Z', durationMin: 50 };
describe('session room appointment window', () => {
  it('does not open before the appointment', () => {
    expect(resolveRoomWindow(session, new Date('2026-11-27T07:59:59Z')).status).toBe('scheduled');
  });
  it('opens exactly at the appointment', () => {
    expect(resolveRoomWindow(session, new Date(session.scheduledAt)).canInteract).toBe(true);
  });
  it.each(['2026-11-27T08:50:00Z', '2026-11-27T11:00:00Z'])(
    'remains open past the planned duration at %s until explicitly ended',
    (time) => {
      expect(resolveRoomWindow(session, new Date(time))).toMatchObject({
        status: 'open',
        canInteract: true,
        closesAt: null,
      });
    },
  );
  it.each(['completed', 'cancelled', 'no-show', 'proposed'])('blocks %s appointments', (status) => {
    expect(
      resolveRoomWindow({ ...session, status }, new Date('2026-11-27T08:20:00Z')).canInteract,
    ).toBe(false);
  });
  it('blocks missing and invalid appointment times', () => {
    expect(resolveRoomWindow({ ...session, scheduledAt: null }).canInteract).toBe(false);
    expect(resolveRoomWindow({ ...session, scheduledAt: 'invalid' }).canInteract).toBe(false);
  });
  it('does not reopen a permanently closed room after rescheduling', () => {
    expect(resolveRoomWindow(session, new Date('2026-11-27T08:20:00Z'), true).status).toBe(
      'closed',
    );
  });
});
