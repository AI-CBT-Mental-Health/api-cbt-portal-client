import { describe, expect, it } from 'vitest';
import { NOTIFICATION_MATRIX } from '../../src/modules/notifications/domain/eventMatrix.js';
import { renderEmail } from '../../src/modules/notifications/domain/emailTemplates.js';

describe('learning notifications', () => {
  it.each([
    'exercise_submitted',
    'exercise_assigned',
    'exercise_due_soon',
    'curriculum_updated',
    'curriculum_invited',
    'session_invited',
  ] as const)('delivers %s to the inbox with a usable email template', (event) => {
    expect(NOTIFICATION_MATRIX[event]).toMatchObject({ inApp: true });
    expect(
      renderEmail(event, { userId: 'c1', data: {}, actionUrl: '/client/sessions?tab=mine' }),
    ).toBeDefined();
  });
});
