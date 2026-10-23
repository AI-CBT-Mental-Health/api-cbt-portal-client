/**
 * Intake — chấm điểm PHQ-9 từ `answers` và suy ra cờ khủng hoảng.
 *
 * Trọng tâm: RÀNG GIỚI TIN CẬY. Trước đây điểm đến từ query string
 * (`?phq9Score=17`) nên client tự khai được — tự khai 0 để né đánh giá, và
 * supervisor mất thông tin quyết định duyệt bác sĩ. Nay server luôn chấm lại
 * từ từng câu trả lời.
 */
import { describe, expect, it } from 'vitest';
import {
  hasCrisisFromAnswers,
  scorePhq9FromAnswers,
} from '../../src/modules/intake/application/IntakeService.js';

/** Bộ 9 câu trả lời PHQ-9, mặc định toàn 0. */
function answers(overrides: Record<string, number> = {}): Record<string, number> {
  return { q1: 0, q2: 0, q3: 0, q4: 0, q5: 0, q6: 0, q7: 0, q8: 0, q9: 0, ...overrides };
}

describe('scorePhq9FromAnswers', () => {
  it('toàn 0 -> 0 điểm', () => {
    expect(scorePhq9FromAnswers(answers())).toBe(0);
  });

  it('tổng 9 câu tối đa = 27', () => {
    const all3 = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [`q${i + 1}`, 3]),
    ) as Record<string, number>;
    expect(scorePhq9FromAnswers(all3)).toBe(27);
  });

  it('cộng đúng tổng các câu', () => {
    expect(scorePhq9FromAnswers(answers({ q1: 3, q2: 2, q5: 1 }))).toBe(6);
  });

  it('bỏ qua câu thiếu (coi như 0)', () => {
    expect(scorePhq9FromAnswers({ q1: 3, q4: 2 })).toBe(5);
  });

  it('clamp giá trị vượt 3 xuống 3', () => {
    expect(scorePhq9FromAnswers(answers({ q1: 99 }))).toBe(3);
  });

  it('clamp giá trị âm lên 0', () => {
    expect(scorePhq9FromAnswers(answers({ q1: -5, q2: 2 }))).toBe(2);
  });

  it('giá trị không phải số -> 0, không làm hỏng tổng', () => {
    const dirty = { ...answers({ q2: 2 }), q4: Number.NaN, q5: Number.POSITIVE_INFINITY };
    expect(scorePhq9FromAnswers(dirty)).toBe(2);
  });

  it('chuỗi số vẫn được chấm (client cũ gửi string)', () => {
    const asStrings = { q1: '3', q2: '2' } as unknown as Record<string, number>;
    expect(scorePhq9FromAnswers(asStrings)).toBe(5);
  });

  it('làm tròn giá trị thập phân', () => {
    expect(scorePhq9FromAnswers(answers({ q1: 2.4, q2: 1.6 }))).toBe(4);
  });

  it('bỏ qua key ngoài q1..q9 (payload rác)', () => {
    expect(scorePhq9FromAnswers({ ...answers({ q1: 1 }), q99: 3, evil: 3 })).toBe(1);
  });
});

describe('hasCrisisFromAnswers', () => {
  it('q9 = 0 -> không khủng hoảng', () => {
    expect(hasCrisisFromAnswers(answers())).toBe(false);
  });

  it('q9 = 1 -> khủng hoảng (ngưỡng >= 1, không phải > 1)', () => {
    expect(hasCrisisFromAnswers(answers({ q9: 1 }))).toBe(true);
  });

  it('q9 = 3 -> khủng hoảng', () => {
    expect(hasCrisisFromAnswers(answers({ q9: 3 }))).toBe(true);
  });

  it('thiếu q9 -> không khủng hoảng (chưa trả lời = chưa có tín hiệu)', () => {
    expect(hasCrisisFromAnswers({ q1: 3 })).toBe(false);
  });

  it('câu khác bằng 3 KHÔNG tạo cờ khủng hoảng', () => {
    expect(hasCrisisFromAnswers(answers({ q1: 3, q2: 3, q8: 3 }))).toBe(false);
  });
});