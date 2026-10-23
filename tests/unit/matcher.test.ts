/**
 * Counselor matching — soft penalty (Provider Guide p.11).
 *
 * Trong kỹ: KHÔNG còn hard filter. Mọi điều kiện chuyển thành điểm trừ để
 * `/client/counselors` luôn có gợi ý, kể cả ca nặng hoặc ca khủng hoảng.
 */
import { describe, expect, it } from 'vitest';
import {
  rankCounselors,
  suggestPopulations,
  suggestSpecialty,
  type MatchableCounselor,
} from '../../src/modules/matching/domain/matcher.js';

const base: MatchableCounselor = {
  id: 't-001',
  specialty: ['Trầm cảm', 'Lo âu'],
  populationSuitability: ['adults', 'comorbidity_ok'],
  crisisCompetent: true,
  maxSeverity: 'severe',
  nextAvailable: '2026-11-01T08:00:00Z',
  rating: 4.8,
  pricePerSession: 700000,
  courseCount: 3,
  treatmentModalities: ['CBT', 'ACT'],
  sessionFormats: ['individual', 'online'],
  experience: 12,
};

const cheap = { ...base, id: 't-002', rating: 4.2, pricePerSession: 300000, experience: 4 };
const newbie = { ...base, id: 't-003', rating: 3.5, courseCount: 0, experience: 1, nextAvailable: null };
const noCrisis = { ...base, id: 't-004', crisisCompetent: false, specialty: ['Thoi gian'] };
const mildOnly = { ...base, id: 't-005', maxSeverity: 'mild' };

describe('rankCounselors — luôn trả về gợi ý (soft penalty)', () => {
  it('crisis=true KHÔNG loại bác sĩ thiếu năng lực, chỉ trừ điểm', () => {
    const results = rankCounselors([base, noCrisis], { crisis: true, phq9Score: 18 });
    expect(results).toHaveLength(2);
    // Bác sĩ có năng lực vẫn đứng đầu.
    expect(results[0]?.id).toBe('t-001');
  });

  it('PHQ-9 >= 15 vẫn giữ bác sĩ không crisisCompetent nhưng đứng sau', () => {
    const results = rankCounselors([noCrisis, base], { phq9Score: 15 });
    expect(results).toHaveLength(2);
    expect(results[0]?.id).toBe('t-001');
  });

  it('bác sĩ thiếu năng lực được đánh dấu requiresSupervision', () => {
    const [worst] = rankCounselors([noCrisis], { crisis: true });
    expect(worst?.requiresSupervision).toBe(true);
    expect(worst?.penaltyTotal).toBeGreaterThan(0);
  });

  it('PHQ-9 >= 20 KHÔNG loại bác sĩ chỉ nhận đến mild', () => {
    const results = rankCounselors([base, mildOnly], { phq9Score: 22 });
    expect(results).toHaveLength(2);
    expect(results[0]?.id).toBe('t-001');
  });

  it('bác sĩ đạt chuẩn không bị trừ điểm nào', () => {
    const [top] = rankCounselors([base], {
      phq9Score: 5,
      specialtyNeeded: ['Trầm cảm'],
      populations: ['adults'],
      preferredFormat: 'online',
    });
    expect(top?.penaltyTotal).toBe(0);
    expect(top?.requiresSupervision).toBe(false);
  });

  it('mảng rỗng -> kết quả rỗng (không phải do filter)', () => {
    expect(rankCounselors([], { phq9Score: 0 })).toEqual([]);
  });

  it('mọi bác sĩ đều thiếu năng lực -> vẫn trả về đủ danh sách', () => {
    const results = rankCounselors([noCrisis, { ...noCrisis, id: 't-006' }], { crisis: true });
    expect(results).toHaveLength(2);
  });

  it('điểm không âm dù trừ nặng nhiều tiêu chí', () => {
    const results = rankCounselors(
      [{ ...base, nextAvailable: null, specialty: [], populationSuitability: [] }],
      { crisis: true, phq9Score: 27, preferredFormat: 'group' },
    );
    expect(results[0]?.matchScore).toBeGreaterThanOrEqual(0);
  });
});

describe('rankCounselors — ordinal severity', () => {
  it('so sánh theo thứ tự chứ không theo thứ tự chuỗi', () => {
    // `'mild' >= 'severe'` là false nếu so lexicographic — phải dùng rank.
    const results = rankCounselors([mildOnly, base], { phq9Score: 12 });
    expect(results[0]?.id).toBe('t-001');
  });

  it('lệch 1 bậc trừ nhẹ hơn lệch 2 bậc', () => {
    const [, moderateOnly, mildOnlyResult] = rankCounselors(
      [base, { ...base, id: 't-m', maxSeverity: 'moderate' }, mildOnly],
      { phq9Score: 22 },
    );
    const moderatePenalty = moderateOnly?.penaltyTotal ?? 0;
    const mildPenalty = mildOnlyResult?.penaltyTotal ?? 0;
    expect(mildPenalty).toBeGreaterThan(moderatePenalty);
  });

  it('`maxSeverity` viết bằng underscore vẫn được chuẩn hoá', () => {
    const underscore = { ...base, id: 't-007', maxSeverity: 'moderately_severe' };
    const [top] = rankCounselors([underscore], { phq9Score: 10 });
    // Band `moderate` cho PHQ 10 → gap 0, không bị trừ.
    expect(top?.penaltyTotal).toBe(0);
  });

  it('concerns nêu rõ mức nghiêm trọng lệch', () => {
    const [worst] = rankCounselors([mildOnly], { phq9Score: 22 });
    expect(worst?.concerns.join(' ')).toContain('supervision');
  });
});

describe('rankCounselors — GAD-7', () => {
  it('GAD-7 cao hơn PHQ-9 thì dùng mức nghiêm trọng của GAD-7', () => {
    // PHQ-9 = 3 (minimal) nhưng GAD-7 = 19 (moderately-severe).
    const [worst] = rankCounselors([mildOnly], { phq9Score: 3, gad7Score: 19 });
    expect(worst?.penaltyTotal).toBeGreaterThan(0);
  });

  it('GAD-7 thấp không ảnh hưởng so với PHQ-9 cao', () => {
    const [top] = rankCounselors([base], { phq9Score: 18, gad7Score: 2 });
    expect(top?.penaltyTotal).toBe(0);
  });

  it('GAD-7 cao trên bác sĩ có năng lực không bị trừ', () => {
    const [top] = rankCounselors([base], { phq9Score: 0, gad7Score: 19 });
    expect(top?.requiresSupervision).toBe(false);
  });
});

describe('rankCounselors — concerns chỉ mô tả điểm trừ', () => {
  it('chuyên môn không trùng -> có concern', () => {
    const [worst] = rankCounselors([noCrisis], {
      phq9Score: 3,
      specialtyNeeded: ['Trầm cảm'],
    });
    expect(worst?.concerns.join(' ')).toContain('Chuyên môn');
  });

  it('chuyên môn trùng -> không có concern chuyên môn', () => {
    const [top] = rankCounselors([base], {
      phq9Score: 3,
      specialtyNeeded: ['Trầm cảm'],
    });
    expect(top?.concerns.join(' ')).not.toContain('Chuyên môn');
  });

  it('không có lịch trống -> có concern', () => {
    const [worst] = rankCounselors([newbie], { phq9Score: 3 });
    expect(worst?.concerns.join(' ')).toContain('lịch trống');
  });
});

describe('rankCounselors — xep hang', () => {
  it('counselor tot hon diem cao hon', () => {
    const results = rankCounselors([newbie, base], { phq9Score: 18 });
    expect(results[0]?.id).toBe('t-001');
  });

  it('matchScore nam trong 0-100', () => {
    for (const c of rankCounselors([base, cheap, newbie], { phq9Score: 18 })) {
      expect(c.matchScore).toBeGreaterThanOrEqual(0);
      expect(c.matchScore).toBeLessThanOrEqual(100);
    }
  });

  it('breakdown duoc kem theo de giai thich diem', () => {
    const [top] = rankCounselors([base], { phq9Score: 18 });
    expect(top?.breakdown).toHaveProperty('specialty');
    expect(top?.breakdown).toHaveProperty('crisis');
    expect(top?.breakdown).toHaveProperty('courseCount');
  });

  it('gioi han theo limit', () => {
    expect(rankCounselors([base, cheap, newbie], { phq9Score: 18 }, 1)).toHaveLength(1);
  });

  it('khong mutate input counselor', () => {
    const input = [{ ...base }];
    rankCounselors(input, { phq9Score: 18 });
    expect(input[0]).not.toHaveProperty('matchScore');
  });

  it('reasons giai thich chuyen mon khop', () => {
    const [top] = rankCounselors([base], { phq9Score: 18, specialtyNeeded: ['Trầm cảm'] });
    expect(top?.reasons.join(' ')).toContain('Trầm cảm');
  });

  it('crisis + PHQ-9 cao -> ghi nhan nang luc xu ly khung hoang', () => {
    const [top] = rankCounselors([base], { phq9Score: 20 });
    expect(top?.reasons.join(' ')).toContain('khủng hoảng');
  });

  it('kinh nghiem >= 10 nam duoc ghi nhan', () => {
    const [top] = rankCounselors([base], { phq9Score: 18 });
    expect(top?.reasons.join(' ')).toContain('12');
  });
});

describe('rankCounselors — diem thanh phan', () => {
  it('chuyen mon trung >= 2 -> diem 1.0', () => {
    const [top] = rankCounselors([base], { specialtyNeeded: ['Trầm cảm', 'Lo âu'] });
    expect(top?.breakdown.specialty).toBe(1);
  });

  it('chuyen mon trung 1 -> 0.7', () => {
    const [top] = rankCounselors([base], { specialtyNeeded: ['Trầm cảm'] });
    expect(top?.breakdown.specialty).toBe(0.7);
  });

  it('khong khai specialty -> 0.6 (khong phan biet)', () => {
    const [top] = rankCounselors([base], {});
    expect(top?.breakdown.specialty).toBe(0.6);
  });

  it('co nextAvailable -> 1 diem, khong co -> 0', () => {
    expect(rankCounselors([base], {})[0]?.breakdown.availability).toBe(1);
    expect(rankCounselors([newbie], {})[0]?.breakdown.availability).toBe(0);
  });

  it('gia <= 500k -> 1 diem, > 1.1tr -> 0.5 diem', () => {
    expect(rankCounselors([cheap], {})[0]?.breakdown.price).toBe(1);
    expect(rankCounselors([{ ...base, pricePerSession: 2000000 }], {})[0]?.breakdown.price).toBe(0.5);
  });

  it('rating chuan hoa theo thang 5', () => {
    expect(rankCounselors([base], {})[0]?.breakdown.rating).toBeCloseTo(4.8 / 5, 5);
  });

  it('format khop -> 1, khong khop -> 0.3', () => {
    expect(rankCounselors([base], { preferredFormat: 'online' })[0]?.breakdown.format).toBe(1);
    expect(rankCounselors([base], { preferredFormat: 'group' })[0]?.breakdown.format).toBe(0.3);
  });
});

describe('suggestSpecialty', () => {
  it('PHQ-9 >= 15 -> tram cam + khung hoang', () => {
    expect(suggestSpecialty(18)).toEqual(['Trầm cảm', 'Khủng hoảng tâm lý']);
  });

  it('PHQ-9 10-14 -> tram cam + lo au', () => {
    expect(suggestSpecialty(12)).toEqual(['Trầm cảm', 'Lo âu']);
  });

  it('PHQ-9 5-9 -> lo au + cang thang', () => {
    expect(suggestSpecialty(7)).toEqual(['Lo âu', 'Căng thẳng']);
  });

  it('PHQ-9 < 5 -> ho tro dong deu + tu cham soc', () => {
    expect(suggestSpecialty(2)).toEqual(['Hỗ trợ đồng đẳng', 'Tự chăm sóc']);
  });

  it('intake text co dau bo sung chuyen mon (port 1-1 FE matcher.js)', () => {
    // Regex trong domain viet co dau — phai truyen text co dau de khop.
    // Khop voi `cbt-portal-client/src/features/matching/domain/matcher.js`.
    const result = suggestSpecialty(3, 'Tôi mất ngủ và hay lo âu');
    expect(result).toContain('Mất ngủ');
  });

  it('intake khong dau KHONG khop regex (giai han cua port hien tai)', () => {
    // Ghi chu hanh vi: cung la mot "bug" o FE. Khi sua FE, sua ca hai noi.
    expect(suggestSpecialty(3, 'Toi mat ngu')).not.toContain('Mất ngủ');
  });

  it('khong trung lap (Set semantics)', () => {
    const result = suggestSpecialty(18, 'Toi bi stress cong viec');
    expect(new Set(result).size).toBe(result.length);
  });

  it('khong co intake -> van goi y theo diem', () => {
    expect(suggestSpecialty(18, undefined)).toHaveLength(2);
  });
});

describe('suggestPopulations', () => {
  it('khong co thong tin -> mac dinh adults + telehealth', () => {
    expect(suggestPopulations(undefined, undefined)).toEqual(['adults', 'telehealth_ok']);
  });

  it('ageGroup adolescent -> adolescents', () => {
    expect(suggestPopulations(undefined, 'adolescent')).toContain('adolescents');
  });

  it('ageGroup older -> older_adults', () => {
    expect(suggestPopulations(undefined, 'older')).toContain('older_adults');
  });

  it('intake "sau sinh" -> perinatal', () => {
    expect(suggestPopulations('Tôi là mẹ sau sinh')).toContain('perinatal');
  });

  it('intake "cựu chiến binh" -> veterans', () => {
    expect(suggestPopulations('Tôi là cựu chiến binh')).toContain('veterans');
  });

  it('intake "quân đội" -> veterans', () => {
    expect(suggestPopulations('Tôi từng phục vụ quân đội')).toContain('veterans');
  });

  it('intake co dau duoc khop sau lowerCase (khong phai so input da lowerCase san)', () => {
    expect(suggestPopulations('TÔI LÀ CỰU CHIẾN BINH')).toContain('veterans');
  });

  it('khong trung lap', () => {
    const result = suggestPopulations('Tôi là học sinh, sinh viên, thiếu niên', 'adolescent');
    expect(new Set(result).size).toBe(result.length);
  });
});
