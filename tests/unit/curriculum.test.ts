/**
 * Curriculum domain — Provider Guide Appendix B (VA MIRECC 2021).
 *
 * Trong ky kiem thu:
 * - `severityInRange` phai chuan hoa ca hai dau (client va curriculum).
 * - `nextSessionAfter` KHONG duoc gan bai tap — giao trinh CBT khong soan san.
 * - `recommendSessionCount` theo Brief CBT 4/8/10/12 buoi.
 */
import { describe, expect, it } from 'vitest';
import {
  calculateCurriculumProgress,
  enrollmentProgressPercent,
  enrollmentStatusAfterProgress,
  extractSessionObjectives,
  nextSessionAfter,
  populationMatches,
  recommendCurricula,
  recommendSessionCount,
  scoreCurriculumForClient,
  severityInRange,
  validateCurriculumForClient,
  type Curriculum,
} from '../../src/modules/treatment/domain/curriculum.js';

const curriculum: Curriculum = {
  id: 'curr-depression',
  minSeverity: 'moderate',
  maxSeverity: 'severe',
  populationSuitability: ['adults', 'comorbidity_ok'],
  targetSpecialty: ['Trầm cảm', 'Lo âu'],
  format: 'individual',
  sessionCount: 8,
  sessions: [
    { number: 1, title: 'Gioi thieu va danh gia', objectives: ['Oboarding', 'PHQ-9'] },
    { number: 2, title: 'Nhan thuc va nghien cuu hanh vi', objectives: ['ABC'] },
    { number: 3, title: 'Danh gia goi y tri', objectives: ['Tranh chap nhan thuc te'] },
  ],
};

describe('severityInRange', () => {
  it('severity nam trong khoang -> true', () => {
    expect(severityInRange('moderate', 'moderate', 'severe')).toBe(true);
    expect(severityInRange('severe', 'mild', 'severe')).toBe(true);
  });

  it('severity duoi khoang -> false', () => {
    expect(severityInRange('mild', 'moderate', 'severe')).toBe(false);
  });

  it('severity tren khoang -> false', () => {
    expect(severityInRange('severe', 'mild', 'moderate')).toBe(false);
  });

  it('chuan hoa underscore/hyphen o ca hai dau', () => {
    expect(severityInRange('moderately_severe', 'moderately-severe', 'severe')).toBe(true);
    expect(severityInRange('moderate', 'trung-binh', 'nang')).toBe(true);
  });

  it('severity khong doc duoc -> fallback rank 1 (mild)', () => {
    expect(severityInRange('khong-ro', 'mild', 'severe')).toBe(true);
  });
});

describe('populationMatches', () => {
  it('client khong khai bao population -> true (khong chan loc)', () => {
    expect(populationMatches([], ['adults'])).toBe(true);
    expect(populationMatches(undefined, ['adults'])).toBe(true);
  });

  it('co overlap -> true', () => {
    expect(populationMatches(['adults', 'veterans'], ['adults'])).toBe(true);
  });

  it('khong overlap -> false', () => {
    expect(populationMatches(['veterans'], ['adolescents'])).toBe(false);
  });
});

describe('validateCurriculumForClient', () => {
  it('client phu hop -> valid, khong canh bao', () => {
    const result = validateCurriculumForClient(curriculum, { phq9Score: 18 });
    expect(result.valid).toBe(true);
    expect(result.reasons).toEqual([]);
  });

  it('client dang crisis -> bat valid, bao phai giao an toan truoc', () => {
    const result = validateCurriculumForClient(curriculum, { hasCrisis: true });
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('khung hoang');
  });

  it('severity ngoai pham vi curriculum -> bat valid', () => {
    // PHQ-9 = 7 -> mild, curriculum yeu cau >= moderate.
    const result = validateCurriculumForClient(curriculum, { phq9Score: 7 });
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('ngoai pham vi');
  });

  it('client khong thuoc nhom doi tuong -> bat valid', () => {
    const result = validateCurriculumForClient(curriculum, {
      phq9Score: 18,
      populations: ['veterans'],
    });
    expect(result.valid).toBe(false);
    expect(result.reasons.join(' ')).toContain('nhom doi tuong');
  });

  it('substance abuse -> canh bao nhung van valid', () => {
    const result = validateCurriculumForClient(curriculum, {
      phq9Score: 18,
      hasSubstanceAbuse: true,
    });
    expect(result.valid).toBe(true);
    expect(result.warnings.join(' ')).toContain('chat kich thich');
  });

  it('axis II -> canh bao nhung van valid', () => {
    const result = validateCurriculumForClient(curriculum, { phq9Score: 18, hasAxisII: true });
    expect(result.valid).toBe(true);
    expect(result.warnings.join(' ')).toContain('Axis II');
  });
});

describe('scoreCurriculumForClient — trong so 40/30/20/10', () => {
  it('severity trong khoang -> nhan day du 40 diem', () => {
    // 40 (sev) + 15 (khong khai specialty) + 20 (pop khop) + 5 (khong co format) = 80
    const score = scoreCurriculumForClient(curriculum, { phq9Score: 18 });
    expect(score).toBe(80);
  });

  it('severity duoi khoang -> chi 15 diem', () => {
    // 15 (sev duoi) + 15 + 20 (pop rong -> match) + 5 = 55
    const score = scoreCurriculumForClient(curriculum, { phq9Score: 3 });
    expect(score).toBe(55);
  });

  it('severity tren khoang -> chi 10 diem', () => {
    // Curriculum max = 'severe' nen PHQ-9 = 27 van nam trong khoang.
    // Dung curriculum cap 'moderate' de thu nhanh "tren khoang".
    const capped = { ...curriculum, maxSeverity: 'moderate' };
    // 10 (sev tren) + 15 + 20 (pop rong -> match) + 5 = 50
    expect(scoreCurriculumForClient(capped, { phq9Score: 27 })).toBe(50);
  });

  it('specialty trung 2 muc -> 30 diem', () => {
    // 40 + 30 + 20 + 5 = 95
    const score = scoreCurriculumForClient(curriculum, {
      phq9Score: 18,
      specialtyNeeded: ['Trầm cảm', 'Lo âu'],
    });
    expect(score).toBe(95);
  });

  it('specialty trung 1 muc -> 20 diem', () => {
    // 40 + 20 + 20 + 5 = 85
    expect(
      scoreCurriculumForClient(curriculum, { phq9Score: 18, specialtyNeeded: ['Trầm cảm'] }),
    ).toBe(85);
  });

  it('specialty khong trung, client co nhieu -> chi 5 diem', () => {
    // 40 + 5 + 20 + 5 = 70
    expect(
      scoreCurriculumForClient(curriculum, {
        phq9Score: 18,
        specialtyNeeded: ['PTSD', 'ADHD'],
      }),
    ).toBe(70);
  });

  it('format khop -> 10 diem thay cho 5 mac dinh', () => {
    // 40 + 15 + 20 + 10 = 85
    expect(
      scoreCurriculumForClient(curriculum, { phq9Score: 18, preferredFormat: 'individual' }),
    ).toBe(85);
  });

  it('format khong khop -> 0 diem', () => {
    // 40 + 15 + 20 + 0 = 75
    expect(scoreCurriculumForClient(curriculum, { phq9Score: 18, preferredFormat: 'group' })).toBe(
      75,
    );
  });

  it('diem luon nam trong 0-100', () => {
    for (const score of [0, 7, 14, 27]) {
      const value = scoreCurriculumForClient(curriculum, { phq9Score: score });
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
  });
});

describe('recommendCurricula', () => {
  const other: Curriculum = {
    ...curriculum,
    id: 'curr-anxiety',
    minSeverity: 'mild',
    maxSeverity: 'moderate',
    targetSpecialty: ['Lo âu'],
  };

  it('sort giam dan theo diem', () => {
    const results = recommendCurricula([other, curriculum], { phq9Score: 18 }, 5);
    expect(results[0]?.curriculum.id).toBe('curr-depression');
    expect(results[0]!.score).toBeGreaterThanOrEqual(results[1]!.score);
  });

  it('gioi han so luong theo limit', () => {
    expect(recommendCurricula([other, curriculum], { phq9Score: 18 }, 1)).toHaveLength(1);
  });

  it('mang rong -> tra ve rong', () => {
    expect(recommendCurricula([], { phq9Score: 10 })).toEqual([]);
  });

  it('moi ket qua kem validation', () => {
    const results = recommendCurricula([curriculum], { phq9Score: 18 });
    expect(results[0]?.validation.valid).toBe(true);
  });
});

describe('extractSessionObjectives', () => {
  it('lay dung objectives theo so buoi', () => {
    expect(extractSessionObjectives(curriculum, 2)).toEqual(['ABC']);
  });

  it('buoi khong ton tai -> mang rong', () => {
    expect(extractSessionObjectives(curriculum, 99)).toEqual([]);
  });

  it('curriculum khong co objectives -> mang rong', () => {
    expect(
      extractSessionObjectives({ ...curriculum, sessions: [{ number: 1, title: 'x' }] }, 1),
    ).toEqual([]);
  });
});

describe('nextSessionAfter — KHONG gan bai tap', () => {
  it('chua hoan thanh buoi nao -> buoi 1', () => {
    expect(nextSessionAfter(curriculum, []).nextSession).toBe(1);
  });

  it('da hoan thanh buoi 1 -> buoi 2', () => {
    expect(
      nextSessionAfter(curriculum, [{ sessionNumber: 1, status: 'completed' }]).nextSession,
    ).toBe(2);
  });

  it('bo qua buoi chua hoan thanh, tra ve buoi dau tien chua lam', () => {
    // Buoi 2 chi "scheduled" -> phai quay ve 2, khong nhay sang 3.
    const result = nextSessionAfter(curriculum, [
      { sessionNumber: 1, status: 'completed' },
      { sessionNumber: 2, status: 'scheduled' },
    ]);
    expect(result.nextSession).toBe(2);
  });

  it('nhan ca 3 trang thai hoan thanh: completed/graded/submitted', () => {
    const result = nextSessionAfter(curriculum, [
      { sessionNumber: 1, status: 'submitted' },
      { sessionNumber: 2, status: 'graded' },
      { sessionNumber: 3, status: 'completed' },
    ]);
    // Mang `sessions` chi co 3 phan tu nen het list -> nextSession = sessionCount (8).
    expect(result.nextSession).toBe(8);
    expect(result.reason).toContain('Self-Management');
  });

  it('het buoi -> bao chuyen sang Self-Management, KHONG gan bai tap', () => {
    const result = nextSessionAfter(curriculum, [
      { sessionNumber: 1, status: 'completed' },
      { sessionNumber: 2, status: 'completed' },
      { sessionNumber: 3, status: 'completed' },
    ]);
    expect(result.reason).toContain('Self-Management');
    expect(result.reason).not.toMatch(/bài tập|homework/i);
  });

  it('reason co tieu de buoi', () => {
    expect(
      nextSessionAfter(curriculum, [{ sessionNumber: 1, status: 'completed' }]).reason,
    ).toContain('Nhan thuc');
  });
});

describe('calculateCurriculumProgress', () => {
  it('0/8 -> 0%', () => {
    expect(calculateCurriculumProgress(curriculum, [])).toBe(0);
  });

  it('4/8 -> 50%', () => {
    const done = [1, 2, 3, 4].map((n) => ({ sessionNumber: n, status: 'completed' }));
    expect(calculateCurriculumProgress(curriculum, done)).toBe(50);
  });

  it('het buoi -> 100% (cat tren)', () => {
    const done = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ sessionNumber: n, status: 'completed' }));
    expect(calculateCurriculumProgress(curriculum, done)).toBe(100);
  });

  it('chi tinh completed/graded, khong tinh submitted', () => {
    const done = [
      { sessionNumber: 1, status: 'completed' },
      { sessionNumber: 2, status: 'submitted' },
    ];
    // 1/8 = 12.5 -> 13
    expect(calculateCurriculumProgress(curriculum, done)).toBe(13);
  });
});

describe('enrollmentProgressPercent — Phase E cap nhat enrollments.progress', () => {
  it('0/8 -> 0%', () => {
    expect(enrollmentProgressPercent(8, 0)).toBe(0);
  });

  it('4/8 -> 50%', () => {
    expect(enrollmentProgressPercent(8, 4)).toBe(50);
  });

  it('1/8 -> 13% (lam tron)', () => {
    expect(enrollmentProgressPercent(8, 1)).toBe(13);
  });

  it('het buoi -> 100%', () => {
    expect(enrollmentProgressPercent(8, 8)).toBe(100);
  });

  it('vuot qua tong so buoi -> cat tren 100%', () => {
    expect(enrollmentProgressPercent(8, 12)).toBe(100);
  });

  it('tong so buoi = 0 -> khong chia cho 0, tra 100% khi da hoan thanh', () => {
    expect(enrollmentProgressPercent(0, 0)).toBe(0);
    expect(enrollmentProgressPercent(0, 1)).toBe(100);
  });

  it('so buoi am -> chuan hoa ve 0', () => {
    expect(enrollmentProgressPercent(8, -3)).toBe(0);
  });

  it('gia tri thuc phan -> bo qua phan thap', () => {
    expect(enrollmentProgressPercent(8, 4.7)).toBe(50);
  });
});

describe('enrollmentStatusAfterProgress', () => {
  it('dat 100% -> completed', () => {
    expect(enrollmentStatusAfterProgress('active', 100)).toBe('completed');
  });

  it('chua du 100% va dang active -> giu active', () => {
    expect(enrollmentStatusAfterProgress('active', 50)).toBe('active');
  });

  it('da paused -> giu paused (khong tu hoi sinh)', () => {
    expect(enrollmentStatusAfterProgress('paused', 50)).toBe('paused');
  });

  it('da dropped -> giu dropped', () => {
    expect(enrollmentStatusAfterProgress('dropped', 50)).toBe('dropped');
    expect(enrollmentStatusAfterProgress('dropped', 100)).toBe('dropped');
  });

  it('da completed thi giu completed', () => {
    expect(enrollmentStatusAfterProgress('completed', 100)).toBe('completed');
  });
});

describe('recommendSessionCount — theo muc do PHQ-9', () => {
  it.each([
    [0, 4],
    [7, 4],
    [12, 8],
    [17, 10],
    [24, 12],
  ])('PHQ-9 %i -> %i buoi', (score, expected) => {
    expect(recommendSessionCount(score).recommended).toBe(expected);
  });

  it('khoang min/max luon bao ham recommended', () => {
    for (const score of [0, 7, 12, 17, 24]) {
      const r = recommendSessionCount(score);
      expect(r.min).toBeLessThanOrEqual(r.recommended);
      expect(r.recommended).toBeLessThanOrEqual(r.max);
    }
  });

  it('muc nang -> nhac dung thuoc', () => {
    // Chuoi trong domain la ASCII (khong dau) de nhat quan voi noi dung khac.
    expect(recommendSessionCount(24).reason).toContain('thuoc');
  });
});
