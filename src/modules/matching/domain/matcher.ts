/**
 * Counselor matching — weighted ranking với soft penalty.
 *
 * specialty 25% + population 25% + crisis competence 10% + availability 15%
 * + rating 15% + price 5% + courses 5% + format 10%.
 *
 * ## Vì sao soft penalty thay vì hard filter
 *
 * Bản đầu dùng `passesHardFilters()` để LOẠI bác sĩ không phù hợp. Hệ quả là
 * `/client/counselors` render rỗng: với điểm PHQ-9 >= 10, mọi bác sĩ có
 * `maxSeverity='mild'` bị loại, và nếu không ai `crisisCompetent` thì danh sách
 * trống hoàn toàn — client đã làm xong đánh giá mà không ai chỉ ra được.
 *
 * Về mặt lâm sàng, điều đó sai: CBT là ngắn hạn có cấu trúc, điều kiện phù
 * hợp là *mức độ phù hợp*, không phải *điều kiện loại trừ tuyệt đối*. Bác sĩ
 * có thể tiếp nhận ca nặng kèm giám sát (Provider Guide p.11 nêu rõ vai trò
 * supervision trong điều trị). Nên nay mọi bác sĩ đều được xếp hạng, thiếu lợi
 * thế bị trừ điểm, và `concerns` nói rõ vì sao bị trừ để supervisor đọc khi duyệt.
 *
 * Pure module: KHÔNG import TypeORM/Express.
 * Nguồn: Provider Guide p.11 (populationSuitability, crisisCompetent, maxSeverity).
 */

/**
 * Mức trừ điểm khi bác sĩ không đạt một tiêu chí — thay vì loại bỏ hẳn.
 *
 * Dùng `type` (không phải `interface`) để TypeScript cấp implicit index
 * signature — `Object.values(penalties)` suy ra `number[]` thay vì `any[]`.
 */
export type Penalties = {
  specialty: number;
  population: number;
  crisis: number;
  availability: number;
  format: number;
};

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

export interface ClientNeeds {
  specialtyNeeded?: string[];
  phq9Score?: number;
  /** Điểm GAD-7 (0-21), nếu có. Dùng cho mức lo âu. */
  gad7Score?: number;
  crisis?: boolean;
  populations?: string[];
  preferredFormat?: string;
}

export interface MatchBreakdown {
  specialty: number;
  population: number;
  crisis: number;
  availability: number;
  rating: number;
  price: number;
  courseCount: number;
  format: number;
}

export type RankedCounselor<T> = T & {
  matchScore: number;
  breakdown: MatchBreakdown;
  /** Tổng điểm trừ đã áp — supervisor đọc để hiểu vì sao bác sĩ đứng thấp. */
  penaltyTotal: number;
  /** Cờ bác sĩ KHÔNG nên nhận ca này dù vẫn được xếp hạng. */
  requiresSupervision: boolean;
  reasons: string[];
  concerns: string[];
};

const POPULATION_LABELS: Record<string, string> = {
  adolescents: 'thanh thiếu niên',
  adults: 'người trưởng thành',
  older_adults: 'người cao tuổi',
  veterans: 'cựu chiến binh',
  perinatal: 'phụ nữ sau sinh',
  telehealth_ok: 'tư vấn từ xa',
  comorbidity_ok: 'đồng bệnh',
  axis_ii_ok: 'rối loạn nhân cách',
};

/**
 * Thứ tự nghiêm trọng của PHQ-9. Bác sĩ khai `maxSeverity` là MỘT chuỗi, nên
 * so sánh phải theo thứ tự chứ không được dùng `>=` trên chuỗi (lỗi cổ điển:
 * `'mild' >= 'severe'` là false vì so sánh lexicographic).
 */
/**
 * Khai index signature rộng (`string`) vì `severityRank()` tra key động từ
 * dữ liệu DB; `noUncheckedIndexedAccess` bật trong `tsconfig.json` nên tra
 * key không tồn tại trả `undefined` — cả 2 chỗ đều có fallback.
 */
const SEVERITY_ORDER: Record<string, number> = {
  minimal: 0,
  mild: 1,
  moderate: 2,
  'moderately-severe': 3,
  severe: 4,
};

/** Nhãn tiếng Việt, hiện trong `concerns` cho supervisor. */
const SEVERITY_LABELS_VI: Record<string, string> = {
  minimal: 'không đáng kể',
  mild: 'nhẹ',
  moderate: 'trung bình',
  'moderately-severe': 'trung bình nặng',
  severe: 'nặng',
};

function severityRank(value: string | undefined | null): number {
  const fallback = SEVERITY_ORDER.moderate ?? 2;
  if (!value) return fallback;
  return SEVERITY_ORDER[value.trim().toLowerCase().replace(/_/g, '-')] ?? fallback;
}

/**
 * Xếp hạng counselor cho client. Pure function.
 *
 * KHÔNG có bước lọc nào loại bác sĩ khỏi kết quả — mọi điều kiện đều thành
 * điểm trừ, nên hàm luôn trả về danh sách xếp hạng kể cả trong ca khó.
 */
export function rankCounselors<T extends MatchableCounselor>(
  counselors: readonly T[],
  clientNeeds: ClientNeeds,
  limit = 5,
): RankedCounselor<T>[] {
  const needed = (clientNeeds.specialtyNeeded ?? []).map((s) => s.toLowerCase());
  const phq = clientNeeds.phq9Score ?? 0;
  const gad7 = clientNeeds.gad7Score ?? 0;
  const crisis = clientNeeds.crisis ?? false;
  const populations = clientNeeds.populations ?? [];
  const preferredFormat = clientNeeds.preferredFormat ?? null;

  /** Nghiêm trọng đòi hỏi: lấy max của PHQ-9 và GAD-7, không bỏ qua cái nào. */
  const requiredSeverity = Math.max(phq, gad7);

  const scored = counselors.map((c) => {
    const breakdown: MatchBreakdown = {
      specialty: scoreSpecialty(c, needed, crisis),
      population: scorePopulation(c, populations),
      crisis: scoreCrisis(c, crisis, requiredSeverity),
      availability: c.nextAvailable ? 1 : 0,
      rating: (c.rating ?? 0) / 5,
      price: scorePrice(c.pricePerSession ?? 0),
      courseCount: Math.min((c.courseCount ?? 0) / 5, 1),
      format: scoreFormat(c, preferredFormat),
    };

    const penalties = computePenalties(c, {
      needed,
      populations,
      crisis,
      requiredSeverity,
      preferredFormat,
    });

    const baseScore =
      breakdown.specialty * 0.25 +
      breakdown.population * 0.25 +
      breakdown.crisis * 0.1 +
      breakdown.availability * 0.15 +
      breakdown.rating * 0.15 +
      breakdown.price * 0.05 +
      breakdown.courseCount * 0.05 +
      breakdown.format * 0.1;

    const penaltyTotal = Object.values(penalties).reduce((sum, p) => sum + p, 0);

    return {
      ...c,
      matchScore: Math.max(0, Math.round((baseScore - penaltyTotal) * 100)),
      breakdown,
      penaltyTotal: Math.round(penaltyTotal * 100),
      requiresSupervision: penaltyTotal > 0,
      reasons: buildReasons(c, breakdown, needed, populations, crisis, requiredSeverity),
      concerns: buildConcerns(c, penalties, requiredSeverity),
    };
  });

  return scored.sort((a, b) => b.matchScore - a.matchScore).slice(0, limit);
}

/** Ngược của `SEVERITY_ORDER`: rank → tên chuẩn, để báo cáo bằng chữ. */
function severityName(rank: number): string {
  const entry = Object.entries<number>(SEVERITY_ORDER).find(([, r]) => r === rank);
  return entry?.[0] ?? 'moderate';
}

/**
 * Chuyển mỗi điều kiện thành điểm trừ.
 *
 * Nguyên tắc: trừ cho vừa đủ để bác sĩ kém phù hợp rơi xuống cuối, nhưng
 * không bao giờ đủ để đẩy điểm âm — `rankCounselors` clamp về 0.
 */
function computePenalties(
  counselor: MatchableCounselor,
  ctx: {
    needed: string[];
    populations: string[];
    crisis: boolean;
    requiredSeverity: number;
    preferredFormat: string | null;
  },
): Penalties {
  const { needed, populations, crisis, requiredSeverity, preferredFormat } = ctx;
  const penalties: Penalties = {
    specialty: 0,
    population: 0,
    crisis: 0,
    availability: 0,
    format: 0,
  };

  // Bác sĩ không đạt tới mức nghiêm trọng của ca.
  //
  // Trừ TIẾN DẦN theo độ lệch chứ không dùng ngưỡng nhị phân: bác sĩ nhận đến
  // `moderate` với ca `severe` (lệch 2) và bác sĩ nhận đến `mild` (lệch 3) đều
  // cần supervision, nhưng người thứ xa hơn nên kém phù hợp hơn. Ngưỡng nhị
  // phân (`gap >= 2 ? A : B`) sẽ phạt hai người bằng nhau — mất khả năng xếp hạng.
  const gap = requiredSeverityToBand(requiredSeverity) - severityRank(counselor.maxSeverity);
  if (gap >= 3) {
    penalties.crisis += 0.3;
  } else if (gap === 2) {
    penalties.crisis += 0.22;
  } else if (gap === 1) {
    penalties.crisis += 0.12;
  }

  // Ca khủng hoảng (Q9 >= 1) mà bác sĩ không có năng lực crisis.
  if (crisis && !counselor.crisisCompetent) {
    penalties.crisis += 0.25;
  }

  if (needed.length > 0 && !hasOverlap(counselor.specialty, needed)) {
    penalties.specialty += 0.15;
  }

  if (populations.length > 0) {
    const suitability = counselor.populationSuitability ?? [];
    if (suitability.length > 0 && !populations.some((p) => suitability.includes(p))) {
      penalties.population += 0.1;
    }
  }

  if (!counselor.nextAvailable) {
    penalties.availability += 0.05;
  }

  if (preferredFormat) {
    const formats = counselor.sessionFormats ?? [];
    if (formats.length > 0 && !formats.includes(preferredFormat)) {
      penalties.format += 0.05;
    }
  }

  return penalties;
}

/** Điểm PHQ-9/GAD-7 (0-27) → bậc nghiêm trọng để so với `maxSeverity`. */
function requiredSeverityToBand(score: number): number {
  if (score >= 20) return SEVERITY_ORDER.severe ?? 4;
  if (score >= 15) return SEVERITY_ORDER['moderately-severe'] ?? 3;
  if (score >= 10) return SEVERITY_ORDER.moderate ?? 2;
  if (score >= 5) return SEVERITY_ORDER.mild ?? 1;
  return SEVERITY_ORDER.minimal ?? 0;
}

function hasOverlap(values: string[], needed: string[]): boolean {
  return values.some((v) => {
    const lower = v.toLowerCase();
    return needed.some((n) => lower.includes(n) || n.includes(lower));
  });
}

function scoreSpecialty(
  counselor: MatchableCounselor,
  needed: string[],
  crisis: boolean,
): number {
  if (needed.length === 0 && !crisis) return 0.6;
  if (crisis && counselor.specialty.some((s) => /trầm cảm|khủng hoảng/i.test(s))) return 1;

  const overlap = counselor.specialty.filter((s) =>
    needed.some((n) => s.toLowerCase().includes(n) || n.includes(s.toLowerCase())),
  ).length;

  if (overlap >= 2) return 1;
  if (overlap === 1) return 0.7;
  return 0.2;
}

function scorePopulation(counselor: MatchableCounselor, populations: string[]): number {
  if (populations.length === 0) return 0.6;
  const suitability = counselor.populationSuitability ?? [];
  if (suitability.length === 0) return 0.4;

  const overlap = populations.filter((p) => suitability.includes(p)).length;
  if (overlap >= 2) return 1;
  if (overlap === 1) return 0.8;
  return 0.3;
}

function scoreCrisis(counselor: MatchableCounselor, crisis: boolean, severity: number): number {
  if (counselor.crisisCompetent) {
    return crisis || severity >= 15 ? 1 : 0.7;
  }
  return 0.3;
}

function scoreFormat(counselor: MatchableCounselor, preferredFormat: string | null): number {
  if (!preferredFormat) return 0.5;
  const formats = counselor.sessionFormats ?? [];
  if (formats.length === 0) return 0.5;
  return formats.includes(preferredFormat) ? 1 : 0.3;
}

function scorePrice(price: number): number {
  if (price <= 0) return 0;
  if (price <= 500000) return 1;
  if (price <= 800000) return 0.85;
  if (price <= 1100000) return 0.7;
  return 0.5;
}

/**
 * Lý do PHÙ HỢP — hiện cho cả client và supervisor.
 * Chỉ nêu điều có bằng chứng, không bịa suy đoán.
 */
function buildReasons(
  counselor: MatchableCounselor,
  breakdown: MatchBreakdown,
  needed: string[],
  populations: string[],
  crisis: boolean,
  severity: number,
): string[] {
  const reasons: string[] = [];

  const overlap = counselor.specialty.filter((s) =>
    needed.some((n) => s.toLowerCase().includes(n) || n.includes(s.toLowerCase())),
  );
  if (overlap.length > 0) {
    reasons.push(`Chuyên môn khớp: ${overlap.join(', ')}`);
  } else if (needed.length === 0) {
    reasons.push('Đa chuyên môn');
  }

  if (populations.length > 0 && breakdown.population >= 0.8) {
    const suitability = counselor.populationSuitability ?? [];
    const popOverlap = populations.filter((p) => suitability.includes(p));
    if (popOverlap.length > 0) {
      const labels = popOverlap.map((p) => POPULATION_LABELS[p] ?? p);
      reasons.push(`Kinh nghiệm với: ${labels.join(', ')}`);
    }
  }

  if (counselor.crisisCompetent && (crisis || severity >= 15)) {
    reasons.push('Có năng lực xử lý khủng hoảng');
  }

  const modalities = counselor.treatmentModalities ?? [];
  if (modalities.length > 0) {
    reasons.push(`Phương pháp: ${modalities.slice(0, 3).join(', ')}`);
  }

  if ((counselor.experience ?? 0) >= 10) {
    reasons.push(`${counselor.experience}+ năm kinh nghiệm`);
  }

  return reasons;
}

/**
 * Điểm TRỪ — chỉ hiện cho supervisor, không hiện cho client.
 *
 * Client không cần biết "bác sĩ này không đủ chuyên môn X" (gây lo lắng vô ích);
 * supervisor cần biết để quyết định duyệt hay chỉ định người khác.
 */
function buildConcerns(
  counselor: MatchableCounselor,
  penalties: Penalties,
  requiredSeverity: number,
): string[] {
  const concerns: string[] = [];
  const requiredBand = requiredSeverityToBand(requiredSeverity);
  const gap = requiredBand - severityRank(counselor.maxSeverity);

  if (gap > 0) {
    const neededLabel = SEVERITY_LABELS_VI[severityName(requiredBand)] ?? 'trung bình';
    concerns.push(
      `Kinh nghiệm nhận ca tối đa ${counselor.maxSeverity}, thấp hơn mức ${neededLabel} của client — cần supervision`,
    );
  }
  if (requiredSeverity >= 15 && !counselor.crisisCompetent) {
    concerns.push('Chưa được đào tạo xử lý khủng hoảng');
  }
  if (penalties.specialty > 0) {
    concerns.push('Chuyên môn không trùng với nhu cầu đã đánh giá');
  }
  if (penalties.population > 0) {
    concerns.push('Chưa có kinh nghiệm với nhóm đối tượng này');
  }
  if (penalties.availability > 0) {
    concerns.push('Chưa có lịch trống sắp tới');
  }
  if (penalties.format > 0) {
    concerns.push('Không hỗ trợ định dạng client muốn');
  }

  return concerns;
}

/** Gợi ý chuyên môn từ PHQ-9 score + intake text. */
export function suggestSpecialty(phq9Score: number, intakeText?: string): string[] {
  const suggestions: string[] = [];
  const score = phq9Score ?? 0;

  if (score >= 15) suggestions.push('Trầm cảm', 'Khủng hoảng tâm lý');
  else if (score >= 10) suggestions.push('Trầm cảm', 'Lo âu');
  else if (score >= 5) suggestions.push('Lo âu', 'Căng thẳng');
  else suggestions.push('Hỗ trợ đồng đẳng', 'Tự chăm sóc');

  if (intakeText) {
    const t = intakeText.toLowerCase();
    if (/mất ngủ|insomnia/.test(t)) suggestions.push('Mất ngủ');
    if (/mẹ|sau sinh|baby|trẻ sơ sinh/.test(t)) suggestions.push('Trầm cảm sau sinh');
    if (/học|sinh viên|teen|thi/.test(t)) suggestions.push('Trầm cảm tuổi teen');
    if (/gia đình|vợ|chồng|ly hôn/.test(t)) suggestions.push('Xung đột gia đình');
    if (/công việc|burnout|stress/.test(t)) suggestions.push('Burnout', 'Căng thẳng nghề nghiệp');
    if (/hoảng sợ|panic|sợ/.test(t)) suggestions.push('Hoảng sợ');
    if (/sang chấn|ptsd|tai nạn/.test(t)) suggestions.push('PTSD');
  }

  return [...new Set(suggestions)];
}

/** Gợi ý nhóm dân số từ age group + intake text. */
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