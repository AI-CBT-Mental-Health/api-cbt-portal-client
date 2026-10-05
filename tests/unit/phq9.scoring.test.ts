/**
 * PHQ-9 scoring — case bien bao phu thu vien tieu chuan.
 *
 * Nguon: Kroenke & Spitzer (2001), PHQ-9 cutoffs 5/10/15/20.
 * Test ky ca goc bien (bien do ngoai 0-27) va chuan hoa severity
 * hai-chieu hyphen/underscore — bug da gap khi FE dung `moderately_severe`
 * trong khi JSON mock dung `moderately-severe`.
 */
import { describe, expect, it } from 'vitest';
import {
  PHQ9_QUESTIONS,
  compareSeverity,
  normalizeSeverity,
  phq9SeverityFromScore,
  scorePhq9,
} from '../../src/modules/phq9/domain/scoring.js';

/** Tao map q1..q9 tu mang 9 gia tri. */
const answers = (values: readonly number[]) =>
  Object.fromEntries(PHQ9_QUESTIONS.map((q, i) => [q.id, values[i] ?? 0]));

describe('normalizeSeverity', () => {
  it('chuan hoa underscore sang hyphen (format FE scoring.js)', () => {
    expect(normalizeSeverity('moderately_severe')).toBe('moderately-severe');
  });

  it('giu nguyen format hyphen (format JSON mock)', () => {
    expect(normalizeSeverity('moderately-severe')).toBe('moderately-severe');
  });

  it('chuan hoa alias tieng Viet', () => {
    expect(normalizeSeverity('trung-binh')).toBe('moderate');
    expect(normalizeSeverity('trung-binh-nang')).toBe('moderately-severe');
    expect(normalizeSeverity('nang')).toBe('severe');
    expect(normalizeSeverity('nhe')).toBe('mild');
  });

  it('chuan hoa alias tieng Anh', () => {
    expect(normalizeSeverity('none')).toBe('minimal');
    expect(normalizeSeverity('minimum')).toBe('minimal');
    expect(normalizeSeverity('light')).toBe('mild');
    expect(normalizeSeverity('mod-severe')).toBe('moderately-severe');
  });

  it('khong phan biet hoa/thuong va khoang trang thua', () => {
    expect(normalizeSeverity('  SEVERE  ')).toBe('severe');
  });

  it('tra null cho gia tri rong/null/khong biet', () => {
    expect(normalizeSeverity(null)).toBeNull();
    expect(normalizeSeverity(undefined)).toBeNull();
    expect(normalizeSeverity('')).toBeNull();
    expect(normalizeSeverity('khong-ton-tai')).toBeNull();
  });
});

describe('compareSeverity', () => {
  it('so sanh dung khi mot ben underscore, ben kia hyphen', () => {
    expect(compareSeverity('moderately_severe', 'severe')).toBeLessThan(0);
    expect(compareSeverity('severe', 'moderately-severe')).toBeGreaterThan(0);
    expect(compareSeverity('moderate', 'trung-binh')).toBe(0);
  });

  it('tra 0 khi hai ben cung gia tri rong (fallback minimal)', () => {
    expect(compareSeverity('khong-ro', 'minimal')).toBe(0);
  });
});

describe('phq9SeverityFromScore — nhung diem bien', () => {
  it.each([
    [0, 'minimal'],
    [4, 'minimal'],
    [5, 'mild'],
    [9, 'mild'],
    [10, 'moderate'],
    [14, 'moderate'],
    [15, 'moderately-severe'],
    [19, 'moderately-severe'],
    [20, 'severe'],
    [27, 'severe'],
  ])('diem %i -> %s', (score, expected) => {
    expect(phq9SeverityFromScore(score).severity).toBe(expected);
  });

  it('cat score ngoai 0-27 vao bien', () => {
    expect(phq9SeverityFromScore(-5).severity).toBe('minimal');
    expect(phq9SeverityFromScore(999).severity).toBe('severe');
  });

  it('khong tra ve score (chi tra severity bang) — score do scorePhq9 lo', () => {
    // `phq9SeverityFromScore` tra `Phq9Severity`, khong phai `Phq9Result`.
    expect(phq9SeverityFromScore(20)).not.toHaveProperty('score');
  });

  it('lam tron score thap phan theo Math.round (14.5 -> 15) — chuyen tie sang bang tren', () => {
    // Math.round(14.5) = 15 → moderately-severe, khong phai moderate.
    expect(phq9SeverityFromScore(14.4).severity).toBe('moderate');
    expect(phq9SeverityFromScore(14.5).severity).toBe('moderately-severe');
    expect(phq9SeverityFromScore(9.4).severity).toBe('mild');
    expect(phq9SeverityFromScore(9.6).severity).toBe('moderate');
  });

  it('NaN / undefined -> minimal (khong throw)', () => {
    expect(phq9SeverityFromScore(Number.NaN).severity).toBe('minimal');
  });
});

describe('scorePhq9', () => {
  it('tong 9 cau, tat ca 0 -> 0 diem, khong crisis', () => {
    const result = scorePhq9(answers([0, 0, 0, 0, 0, 0, 0, 0, 0]));
    expect(result.score).toBe(0);
    expect(result.crisis).toBe(false);
    expect(result.severity.severity).toBe('minimal');
  });

  it('tong 9 cau, tat ca 3 -> 27 diem, severe', () => {
    const result = scorePhq9(answers([3, 3, 3, 3, 3, 3, 3, 3, 3]));
    expect(result.score).toBe(27);
    expect(result.severity.severity).toBe('severe');
  });

  it('Q9 >= 1 bat buoc crisis=true bat ke diem thap', () => {
    // 8 cau dau 0, chi Q9 = 1 -> tong 1 diem (minimal) nhung van crisis.
    const result = scorePhq9(answers([0, 0, 0, 0, 0, 0, 0, 0, 1]));
    expect(result.score).toBe(1);
    expect(result.severity.severity).toBe('minimal');
    expect(result.crisis).toBe(true);
  });

  it('Q9 = 0 khong crisis', () => {
    expect(scorePhq9(answers([0, 0, 0, 0, 0, 0, 0, 0, 0])).crisis).toBe(false);
  });

  it('gia tri thieu/null/undefined coi nhu 0', () => {
    const result = scorePhq9({ q1: 2, q2: null, q3: undefined });
    expect(result.score).toBe(2);
  });

  it('gia tri ngoai 0-3 bi cat vao bien', () => {
    expect(scorePhq9({ q1: 5, q2: 9, q3: -3 }).score).toBe(3 + 3);
  });

  it('gia tri khong phai so (chuoi rong / chuoi) -> 0', () => {
    // `Number('abc') || 0` = 0, `Number('') || 0` = 0 — khong duoc NaN lan sang tong.
    expect(scorePhq9({ q1: 'abc', q2: '', q3: null }).score).toBe(0);
  });

  it('gia tri chuoi so duoc parse', () => {
    expect(scorePhq9({ q1: '3', q2: '2' }).score).toBe(5);
  });

  it('crisis luon chen recommendation khan cap dau danh sach', () => {
    const result = scorePhq9(answers([0, 0, 0, 0, 0, 0, 0, 0, 2]));
    expect(result.recommendations[0]).toContain('111');
  });

  it('khong crisis thi khong co recommendation khan cap', () => {
    const result = scorePhq9(answers([0, 0, 0, 0, 0, 0, 0, 0, 0]));
    expect(result.recommendations.join(' ')).not.toContain('111');
  });

  it('recommendations doi theo muc do', () => {
    const mild = scorePhq9(answers([1, 1, 1, 1, 1, 0, 0, 0, 0]));
    const severe = scorePhq9(answers([3, 3, 3, 3, 3, 3, 3, 3, 0]));
    expect(mild.recommendations).not.toEqual(severe.recommendations);
    expect(severe.recommendations.join(' ')).toContain('bác sĩ tâm thần');
  });
});
