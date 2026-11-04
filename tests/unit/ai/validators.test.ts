/**
 * Zod validators — test LLMs có schema strict và đúng kiểu dữ liệu.
 *
 * Nếu schema thay đổi, những test này sẽ fail và bắt buộc sửa prompt tương ứng.
 */
import { describe, expect, it } from 'vitest';
import {
  ChatAnalyzeLlmSchema,
  CrisisLlmSchema,
  MatchingLlmSchema,
  QuizGenLlmSchema,
  SoapNoteLlmSchema,
  ThoughtRecordLlmSchema,
} from '../../../src/modules/ai/domain/validators.js';

describe('CrisisLlmSchema', () => {
  it('chấp nhận output hợp lệ', () => {
    const result = CrisisLlmSchema.safeParse({
      severity: 'high',
      riskLevel: 85,
      flaggedTerms: ['tự tử'],
      recommendation: 'Liên hệ 115',
      actions: ['Gọi 115'],
    });
    expect(result.success).toBe(true);
  });

  it('từ chối severity không hợp lệ', () => {
    const result = CrisisLlmSchema.safeParse({
      severity: 'critical',
      riskLevel: 50,
      flaggedTerms: [],
      recommendation: '',
      actions: [],
    });
    expect(result.success).toBe(false);
  });

  it('từ chối riskLevel ngoài 0-100', () => {
    const result = CrisisLlmSchema.safeParse({
      severity: 'low',
      riskLevel: 150,
      flaggedTerms: [],
      recommendation: '',
      actions: [],
    });
    expect(result.success).toBe(false);
  });

  it('strict: field lạ bị từ chối', () => {
    const result = CrisisLlmSchema.safeParse({
      severity: 'low',
      riskLevel: 10,
      flaggedTerms: [],
      recommendation: '',
      actions: [],
      extraField: 'foo',
    });
    expect(result.success).toBe(false);
  });
});

describe('ThoughtRecordLlmSchema', () => {
  it('chấp nhận 1-3 distortions', () => {
    const valid = {
      distortions: [
        { type: 'catastrophizing', confidence: 0.9, reason: 'thổi phóng đại' },
      ],
      socraticQuestions: ['Có bằng chứng nào khác?', 'Điều tệ nhất có thật không?'],
      balancedThought: 'Mình có thể học hỏi',
      reframingPrompt: 'Thử nhìn từ góc khác',
    };
    expect(ThoughtRecordLlmSchema.safeParse(valid).success).toBe(true);
  });

  it('từ chối 0 distortions (cần ≥1)', () => {
    const result = ThoughtRecordLlmSchema.safeParse({
      distortions: [],
      socraticQuestions: ['a', 'b'],
      balancedThought: 'x',
      reframingPrompt: 'y',
    });
    expect(result.success).toBe(false);
  });
});

describe('MatchingLlmSchema', () => {
  it('chấp nhận output với crisisCompetenceRequired=true', () => {
    const result = MatchingLlmSchema.safeParse({
      suggestedSpecialties: ['Trầm cảm', 'Lo âu'],
      suggestedPopulations: ['adults'],
      crisisCompetenceRequired: true,
      matchRationale: 'Match vì chuyên môn + khả năng xử lý crisis',
    });
    expect(result.success).toBe(true);
  });
});

describe('SoapNoteLlmSchema', () => {
  it('chấp nhận output với subjective trống (transcript ngắn)', () => {
    const result = SoapNoteLlmSchema.safeParse({
      subjective: '',
      objective: '',
      assessment: '',
      plan: '',
      homeworkSuggestions: [],
    });
    expect(result.success).toBe(true);
  });
});

describe('QuizGenLlmSchema', () => {
  it('chấp nhận 1 câu mcq', () => {
    const result = QuizGenLlmSchema.safeParse({
      questions: [
        {
          type: 'mcq',
          content: 'Catastrophizing là gì?',
          options: [
            { id: 'a', text: 'Thổi phóng đại' },
            { id: 'b', text: 'Đọc ý người khác' },
          ],
          correctAnswer: 'a',
          explanation: 'Catastrophizing thổi phóng đại tình thế xấu nhất.',
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('từ chối questions rỗng', () => {
    const result = QuizGenLlmSchema.safeParse({ questions: [] });
    expect(result.success).toBe(false);
  });

  /**
   * `kimi-k3` tự thêm `id` cho câu hỏi/đáp án. Field này vô hại nhưng `.strict()`
   * từng làm cả bài quiz hợp lệ bị vứt bỏ → `result: null` → UI báo "AI không
   * trả lời" (xem log `Unrecognized key: "id"` của feature `quiz_gen`).
   */
  it('bỏ qua field `id` thừa do model tự thêm vào câu hỏi và đáp án', () => {
    const result = QuizGenLlmSchema.safeParse({
      questions: [
        {
          id: 'q1',
          type: 'mcq',
          content: 'Cognitive triad gồm mấy thành phần?',
          options: [
            { id: 'a', text: 'Ba' },
            { id: 'b', text: 'Bốn' },
          ],
          correctAnswer: 'a',
          explanation: 'Cognitive triad gồm suy nghĩ, cảm xúc và hành vi.',
        },
      ],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.questions.length).toBe(1);
      expect(result.data.questions.map((q) => Object.keys(q))).toEqual([
        ['type', 'content', 'options', 'correctAnswer', 'explanation'],
      ]);
    }
  });

  it('vẫn từ chối câu hỏi thiếu trường bắt buộc', () => {
    const result = QuizGenLlmSchema.safeParse({
      questions: [{ id: 'q1', type: 'mcq', content: 'Thiếu đáp án' }],
    });
    expect(result.success).toBe(false);
  });
});

describe('ChatAnalyzeLlmSchema', () => {
  it('chấp nhận 0 distortions (không phải lúc nào cũng có)', () => {
    const result = ChatAnalyzeLlmSchema.safeParse({
      sentiment: 'positive',
      distortions: [],
      suggestedFrameworks: [],
      empathicReply: 'Tuyệt vời!',
    });
    expect(result.success).toBe(true);
  });
});