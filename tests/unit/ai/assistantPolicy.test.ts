import { describe, expect, it } from 'vitest';
import {
  assertAssistantAccess,
  validateAssistantAnswer,
  assistantCacheTtl,
} from '../../../src/modules/ai/domain/assistantPolicy.js';

const actor = { id: 'c1', role: 'client' as const };
describe('assistant policy', () => {
  it('rejects a client reading another client before loading context', () => {
    expect(() => assertAssistantAccess(actor, 'progress', 'c2')).toThrow();
    expect(() => assertAssistantAccess(actor, 'progress', 'c1')).not.toThrow();
  });
  it('restricts operations and clinical capabilities to their roles', () => {
    expect(() => assertAssistantAccess(actor, 'operations')).toThrow();
    expect(() => assertAssistantAccess({ id: 't1', role: 'therapist' }, 'operations')).toThrow();
    expect(() => assertAssistantAccess({ id: 'a1', role: 'admin' }, 'operations')).not.toThrow();
    expect(() => assertAssistantAccess(actor, 'soap')).toThrow();
  });
  it('keeps operational admins outside individual clinical records', () => {
    expect(() => assertAssistantAccess({ id: 'a1', role: 'admin' }, 'soap', 'c1')).toThrow();
    expect(() => assertAssistantAccess({ id: 'a1', role: 'admin' }, 'progress', 'c1')).toThrow();
    expect(() => assertAssistantAccess({ id: 'a1', role: 'admin' }, 'feedback')).toThrow();
    expect(() => assertAssistantAccess({ id: 'a1', role: 'admin' }, 'content')).not.toThrow();
  });
  it('rejects invented references and strips unknown output fields', () => {
    expect(
      validateAssistantAnswer({ summary: 'Test', suggestions: [], sourceIds: ['invented'] }, [
        's1',
      ]),
    ).toBeNull();
    expect(
      validateAssistantAnswer(
        { summary: 'Test', suggestions: ['Next'], sourceIds: ['s1'], sql: 'DELETE' },
        ['s1'],
      ),
    ).toEqual({ summary: 'Test', suggestions: ['Next'], sourceIds: ['s1'] });
  });
  it('requires sources for claims and validates output bounds', () => {
    expect(
      validateAssistantAnswer({ summary: 'Claim', suggestions: [], sourceIds: [] }, ['s1']),
    ).toBeNull();
    expect(
      validateAssistantAnswer({ summary: '', suggestions: [], sourceIds: ['s1'] }, ['s1']),
    ).toBeNull();
  });
  it('rejects non-Vietnamese Han script in summaries and suggestions', () => {
    for (const output of [
      { summary: 'Quan hệ nhân\u56e0\u679c', suggestions: [], sourceIds: ['s1'] },
      { summary: 'Tóm tắt', suggestions: ['Theo dõi \u56e0'], sourceIds: ['s1'] },
    ]) {
      expect(validateAssistantAnswer(output, ['s1'])).toBeNull();
    }
  });
  it('does not cache crisis, clinical drafts or shared private conversations', () => {
    expect(assistantCacheTtl('safety')).toBe(0);
    expect(assistantCacheTtl('soap')).toBe(0);
    expect(assistantCacheTtl('conversation')).toBe(0);
    expect(assistantCacheTtl('article')).toBeGreaterThan(0);
  });
});
