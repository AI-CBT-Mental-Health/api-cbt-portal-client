/**
 * Counselor matching — weighted ranking.
 * specialty 25% + population 25% + crisis competence 10% + availability 15%
 * + rating 15% + price 5% + courses 5%.
 *
 * Pure module: KHONG import TypeORM/Express.
 * Nguon: Provider Guide p.11 (populationSuitability, crisisCompetent, maxSeverity).
 */

export interface MatchableCounselor {
  id: string;
  specialty: string[];
  populationSuitability?: string[];
  crisisCompetent?: boolean;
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
  reasons: string[];
};

const POPULATION_LABELS: Record<string, string> = {
  adolescents: 'thanh thieu nien',
  adults: 'nguoi truong thanh',
  older_adults: 'nguoi cao tuoi',
  veterans: 'cuu chien binh',
  perinatal: 'phu nu sau sinh',
  telehealth_ok: 'tu van tu xa',
  comorbidity_ok: 'dong benh',
  axis_ii_ok: 'roi loan nhan cach',
};

/**
 * Xep hang counselor cho client. Pure function.
 * Chi tra ve counselor vuot qua hard filter.
 */
export function rankCounselors<T extends MatchableCounselor>(
  counselors: readonly T[],
  clientNeeds: ClientNeeds,
  limit = 5,
): RankedCounselor<T>[] {
  const needed = (clientNeeds.specialtyNeeded ?? []).map((s) => s.toLowerCase());
  const phq = clientNeeds.phq9Score ?? 0;
  const crisis = clientNeeds.crisis ?? false;
  const populations = clientNeeds.populations ?? [];
  const preferredFormat = clientNeeds.preferredFormat ?? null;

  const scored = counselors
    .filter((c) => passesHardFilters(c, { phq, crisis }))
    .map((c) => {
      const breakdown: MatchBreakdown = {
        specialty: scoreSpecialty(c, needed, crisis),
        population: scorePopulation(c, populations),
        crisis: scoreCrisis(c, crisis, phq),
        availability: c.nextAvailable ? 1 : 0,
        rating: (c.rating ?? 0) / 5,
        price: scorePrice(c.pricePerSession ?? 0),
        courseCount: Math.min((c.courseCount ?? 0) / 5, 1),
        format: scoreFormat(c, preferredFormat),
      };

      const matchScore =
        breakdown.specialty * 0.25 +
        breakdown.population * 0.25 +
        breakdown.crisis * 0.1 +
        breakdown.availability * 0.15 +
        breakdown.rating * 0.15 +
        breakdown.price * 0.05 +
        breakdown.courseCount * 0.05;

      return {
        ...c,
        matchScore: Math.round(matchScore * 100),
        breakdown,
        reasons: buildReasons(c, breakdown, needed, populations, crisis, phq),
      };
    });

  return scored.sort((a, b) => b.matchScore - a.matchScore).slice(0, limit);
}

/**
 * Hard filters — counselor khong dat se bi loai khoi ket qua.
 * Crisis (PHQ-9 Q9 >= 1) hoac PHQ-9 >= 15 → bat buoc crisisCompetent.
 */
function passesHardFilters(
  counselor: MatchableCounselor,
  context: { phq: number; crisis: boolean },
): boolean {
  const { phq, crisis } = context;

  if ((crisis || phq >= 15) && !counselor.crisisCompetent) {
    return false;
  }
  const maxSeverity = counselor.maxSeverity;
  if (phq >= 20 && (maxSeverity === 'mild' || maxSeverity === 'moderate')) {
    return false;
  }
  if (phq >= 15 && maxSeverity === 'mild') {
    return false;
  }
  if (phq >= 10 && maxSeverity === 'mild') {
    return false;
  }
  return true;
}

function scoreSpecialty(
  counselor: MatchableCounselor,
  needed: string[],
  crisis: boolean,
): number {
  if (needed.length === 0 && !crisis) return 0.6;
  if (crisis && counselor.specialty.some((s) => /tram cam|khung hoang/i.test(s))) return 1;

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

function scoreCrisis(counselor: MatchableCounselor, crisis: boolean, phq: number): number {
  if (counselor.crisisCompetent) {
    return crisis || phq >= 15 ? 1 : 0.7;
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

function buildReasons(
  counselor: MatchableCounselor,
  breakdown: MatchBreakdown,
  needed: string[],
  populations: string[],
  crisis: boolean,
  phq: number,
): string[] {
  const reasons: string[] = [];

  const overlap = counselor.specialty.filter((s) =>
    needed.some((n) => s.toLowerCase().includes(n) || n.includes(s.toLowerCase())),
  );
  if (overlap.length > 0) {
    reasons.push(`Chuyen mon khop: ${overlap.join(', ')}`);
  } else if (needed.length === 0) {
    reasons.push('Da chuyen mon');
  }

  if (populations.length > 0 && breakdown.population >= 0.8) {
    const suitability = counselor.populationSuitability ?? [];
    const popOverlap = populations.filter((p) => suitability.includes(p));
    if (popOverlap.length > 0) {
      const labels = popOverlap.map((p) => POPULATION_LABELS[p] ?? p);
      reasons.push(`Kinh nghiem voi: ${labels.join(', ')}`);
    }
  }

  if (counselor.crisisCompetent && (crisis || phq >= 15)) {
    reasons.push('Co nang luc xu ly khung hoang');
  }

  const modalities = counselor.treatmentModalities ?? [];
  if (modalities.length > 0) {
    reasons.push(`Phuong phap: ${modalities.slice(0, 3).join(', ')}`);
  }

  if ((counselor.experience ?? 0) >= 10) {
    reasons.push(`${counselor.experience}+ nam kinh nghiem`);
  }

  return reasons;
}

/** Goi y chuyen mon tu PHQ-9 score + intake text. */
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

/** Goi y nhom danh tu age group + intake text. */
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
