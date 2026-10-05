/**
 * GAD-7 scoring — Spitzer et al. (2006) cutoffs 5/10/15.
 *
 * Khac PHQ-9: GAD-7 KHONG co cau crisis nen khong co co `crisis` flag.
 * Diem toi da 21 (7 cau x 3) nen khong co bang `moderately-severe`.
 */
import { describe, expect, it } from 'vitest';
import {
  GAD7_QUESTIONS,
  gad7SeverityFromScore,
  scoreGad7,
} from '../../src/modules/gad7/domain/scoring.js';

const answers = (values: readonly number[]) =>
  Object.fromEntries(GAD7_QUESTIONS.map((q, i) => [q.id, values[i] ?? 0]));

describe('gad7SeverityFromScore — nhung diem bien', () => {
  it.each([
    [0, 'minimal'],
    [4, 'minimal'],
    [5, 'mild'],
    [9, 'mild'],
    [10, 'moderate'],
    [14, 'moderate'],
    [15, 'severe'],
    [21, 'severe'],
  ])('diem %i -> %s', (score, expected) => {
    expect(gad7SeverityFromScore(score).severity).toBe(expected);
  });

  it('cat score ngoai 0-21 vao bien', () => {
    expect(gad7SeverityFromScore(-1).severity).toBe('minimal');
    expect(gad7SeverityFromScore(100).severity).toBe('severe');
  });

  it('diem 14 -> moderate, 15 -> severe (khong co muc trung binh nang)', () => {
    expect(gad7SeverityFromScore(14).severity).not.toBe('moderately-severe');
    expect(gad7SeverityFromScore(15).severity).toBe('severe');
  });
});

describe('scoreGad7', () => {
  it('tong 7 cau, tat ca 0 -> 0 diem', () => {
    const result = scoreGad7(answers([0, 0, 0, 0, 0, 0, 0]));
    expect(result.score).toBe(0);
    expect(result.severity.severity).toBe('minimal');
  });

  it('tong 7 cau, tat ca 3 -> 21 diem', () => {
    const result = scoreGad7(answers([3, 3, 3, 3, 3, 3, 3]));
    expect(result.score).toBe(21);
    expect(result.severity.severity).toBe('severe');
  });

  it('khong bao gio co co crisis (khac PHQ-9)', () => {
    const result = scoreGad7(answers([3, 3, 3, 3, 3, 3, 3]));
    expect(result).not.toHaveProperty('crisis');
  });

  it('gia tri thieu/thieu/null coi nhu 0', () => {
    expect(scoreGad7({ q1: 2, q2: null }).score).toBe(2);
    expect(scoreGad7({}).score).toBe(0);
  });

  it('gia tri ngoai 0-3 bi cat vao bien', () => {
    // 10 -> 3 (cat tren), -5 -> 0 (cat duoi).
    expect(scoreGad7({ q1: 10, q2: -5 }).score).toBe(3);
  });

  it('recommendations doi theo muc do', () => {
    const minimal = scoreGad7(answers([0, 0, 0, 0, 0, 0, 0]));
    const severe = scoreGad7(answers([3, 3, 3, 3, 3, 3, 3]));
    expect(minimal.recommendations).toHaveLength(1);
    expect(severe.recommendations[0]).toContain('khẩn cấp');
  });
});
