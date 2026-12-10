/**
 * Counselor matching — shape hồ sơ tối thiểu cho luồng ghép 5P.
 *
 * Module này KHÔNG còn chấm điểm hay xếp hạng theo PHQ-9/GAD-7. Luồng ghép
 * duy nhất là 5P: `recommendCounselors` lọc ứng viên theo formulation đã lưu
 * rồi nhờ AI chọn. Ở đây chỉ giữ type dùng chung và helper suy nhóm đối tượng
 * từ tuổi/câu chuyện (không dựa trên thang điểm).
 *
 * Pure module: KHÔNG import TypeORM/Express.
 */

export interface MatchableCounselor {
  id: string;
  specialty: string[];
  populationSuitability?: string[];
  crisisCompetent?: boolean;
  /** Mức nghiêm trọng cao nhất bác sĩ sẵn sàng nhận: `mild`..`severe`. */
  maxSeverity?: string;
  nextAvailable?: string | null;
  rating?: number;
  pricePerSession?: number;
  courseCount?: number;
  treatmentModalities?: string[];
  sessionFormats?: string[];
  experience?: number;
  [key: string]: unknown;
}

/**
 * Gợi ý nhóm dân số từ age group + intake text.
 *
 * Không dùng điểm số: chỉ dựa trên dữ kiện người dùng đã khai (tuổi, câu chuyện).
 */
export function suggestPopulations(
  intakeText: string | undefined,
  ageGroup?: string,
): string[] {
  const pops: string[] = [];
  const t = (intakeText ?? '').toLowerCase();

  if (ageGroup === 'adolescent' || /teen|sinh viên|học sinh/.test(t)) {
    pops.push('adolescents');
  }
  if (ageGroup === 'older' || /lớn tuổi|nghỉ hưu/.test(t)) {
    pops.push('older_adults');
  }
  if (/sau sinh|mẹ/.test(t)) {
    pops.push('perinatal');
  }
  if (/cựu chiến binh|quân đội/.test(t)) {
    pops.push('veterans');
  }
  if (pops.length === 0) {
    pops.push('adults', 'telehealth_ok');
  }
  return [...new Set(pops)];
}
