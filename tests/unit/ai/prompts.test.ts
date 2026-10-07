/**
 * Prompts — test mỗi prompt builder trả về messages hợp lệ và có chứa
 * các từ khóa cần thiết cho LLM (system + user).
 */
import { describe, expect, it } from 'vitest';
import {
  chatAnalyzePrompt,
  crisisPrompt,
  matchingPrompt,
  quizGenPrompt,
  soapNotePrompt,
  thoughtRecordPrompt,
} from '../../../src/modules/ai/domain/prompts.js';

describe('crisisPrompt', () => {
  it('có system + user, system chứa "severity"', () => {
    const msgs = crisisPrompt({ text: 'muốn chết' });
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.role).toBe('system');
    expect(msgs[1]!.role).toBe('user');
    expect(msgs[0]!.content.toLowerCase()).toContain('severity');
  });

  it('user content chứa text input', () => {
    const msgs = crisisPrompt({ text: 'đang buồn' });
    expect(msgs[1]!.content).toContain('đang buồn');
  });
});

describe('chatAnalyzePrompt', () => {
  it('có nhắc đến distortions + empathic', () => {
    const msgs = chatAnalyzePrompt({ text: 'hi' });
    expect(msgs[0]!.content.toLowerCase()).toMatch(/distortion/);
    expect(msgs[0]!.content.toLowerCase()).toMatch(/empathic/);
  });

  it('include conversationHistory vào user', () => {
    const msgs = chatAnalyzePrompt({
      text: 'hi',
      conversationHistory: [{ role: 'user', content: 'prior' }],
    });
    expect(msgs[1]!.content).toContain('prior');
  });
});

describe('thoughtRecordPrompt', () => {
  it('có schema với balancedThought', () => {
    const msgs = thoughtRecordPrompt({ automaticThoughts: 'x' });
    expect(msgs[0]!.content).toContain('balancedThought');
  });
});

describe('matchingPrompt', () => {
  it('có schema với suggestedSpecialties', () => {
    const msgs = matchingPrompt({ intakeText: 'x' });
    expect(msgs[0]!.content).toContain('suggestedSpecialties');
  });
});

describe('soapNotePrompt', () => {
  it('có S/O/A/P schema', () => {
    const msgs = soapNotePrompt({ transcript: 'x' });
    expect(msgs[0]!.content).toMatch(/Subjective|Objective|Assessment|Plan/);
  });
});

describe('quizGenPrompt', () => {
  it('giới hạn count tối đa 20', () => {
    const msgs = quizGenPrompt({ topic: 'x', count: 100 });
    expect(msgs[1]!.content).toContain('20'); // ép về 20
  });

  it('giới hạn count tối thiểu 1', () => {
    const msgs = quizGenPrompt({ topic: 'x', count: 0 });
    expect(msgs[1]!.content).toContain('1');
  });
});