import { describe, expect, it } from 'vitest';
import type { Role } from '../../../src/config/constants.js';
import { buildAssistantInstructions } from '../../../src/modules/ai/domain/assistantPolicy.js';

describe('role-specific assistant instructions', () => {
  it('uses a distinct remit for each authenticated role', () => {
    const prompts = ['client', 'therapist', 'supervisor', 'admin'].map((role) =>
      buildAssistantInstructions({ id: 'private-account-id', role: role as Role }, false),
    );
    expect(new Set(prompts).size).toBe(4);
    expect(prompts[0]).toContain('cảm xúc');
    expect(prompts[1]).toContain('chấm bài');
    expect(prompts[2]).toContain('điều tra');
    expect(prompts[3]).toContain('bảo mật');
    for (const prompt of prompts) {
      expect(prompt).not.toContain('private-account-id');
      expect(prompt).toContain('Không tiết lộ');
      expect(prompt).toContain('Không khẳng định đã gửi');
    }
  });
  it('distinguishes the reviewed client from the authenticated staff member', () => {
    expect(buildAssistantInstructions({ id: 't1', role: 'therapist' }, true)).toContain(
      'khách hàng đang được xem',
    );
  });
});
