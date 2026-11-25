import type { MatchableCounselor } from '../domain/matcher.js';

export interface RecommendationIntake {
  completedAt: string | null;
  phq9Score: number;
  gad7Score: number | null;
  phq9Crisis: boolean;
  intakeText: string | null;
  ageGroup: string | null;
}
export interface AiSelection {
  suggestedSpecialties: string[];
  recommendations: Array<{ counselorId: string; explanation: string }>;
}
export type SelectCounselors = (input: {
  intake: RecommendationIntake;
  counselors: readonly MatchableCounselor[];
}) => Promise<AiSelection | null>;
export interface RecommendationResult<T> {
  status: 'ready' | 'intake_required' | 'ai_unavailable' | 'no_match';
  counselors: Array<T & { aiExplanation: string }>;
  otherCounselors: readonly T[];
  specialtyNeeded: string[];
}

function supportsIntake(c: MatchableCounselor, intake: RecommendationIntake): boolean {
  if (intake.phq9Crisis && !c.crisisCompetent) return false;
  const phqBand =
    intake.phq9Score >= 20
      ? 4
      : intake.phq9Score >= 15
        ? 3
        : intake.phq9Score >= 10
          ? 2
          : intake.phq9Score >= 5
            ? 1
            : 0;
  const gad = intake.gad7Score ?? 0;
  const gadBand = gad >= 15 ? 4 : gad >= 10 ? 2 : gad >= 5 ? 1 : 0;
  const bands: Record<string, number> = {
    minimal: 0,
    mild: 1,
    moderate: 2,
    'moderately-severe': 3,
    severe: 4,
  };
  const capacity = bands[(c.maxSeverity ?? '').toLowerCase().replace(/_/g, '-')];
  if (Math.max(phqBand, gadBand) > (capacity ?? -1)) return false;
  const age = intake.ageGroup;
  const population =
    age === 'adolescent' ? 'adolescents' : age === 'older' ? 'older_adults' : 'adults';
  return (c.populationSuitability ?? []).includes(population);
}

function isValidSelection(
  selection: AiSelection,
  candidates: readonly MatchableCounselor[],
): boolean {
  const picks = selection.recommendations;
  return (
    picks.length <= 3 &&
    new Set(picks.map((p) => p.counselorId)).size === picks.length &&
    picks.every(
      (p) => p.explanation.trim().length > 0 && candidates.some((c) => c.id === p.counselorId),
    )
  );
}

export async function recommendCounselors<T extends MatchableCounselor>(
  counselors: readonly T[],
  intake: RecommendationIntake | null,
  select: SelectCounselors,
): Promise<RecommendationResult<T>> {
  const empty = { counselors: [], otherCounselors: counselors, specialtyNeeded: [] };
  if (!intake?.completedAt) return { ...empty, status: 'intake_required' };
  const candidates = counselors.filter((c) => supportsIntake(c, intake));
  if (candidates.length === 0) return { ...empty, status: 'no_match' };
  const selection = await select({ intake, counselors: candidates }).catch(() => null);
  if (!selection || !isValidSelection(selection, candidates)) {
    return { ...empty, status: 'ai_unavailable' };
  }
  const selected = selection.recommendations.map((pick) => ({
    ...candidates.find((c) => c.id === pick.counselorId)!,
    aiExplanation: pick.explanation.trim(),
  }));
  const selectedIds = new Set(selected.map((c) => c.id));
  return {
    status: selected.length > 0 ? 'ready' : 'no_match',
    counselors: selected,
    otherCounselors: counselors.filter((c) => !selectedIds.has(c.id)),
    specialtyNeeded: selection.suggestedSpecialties,
  };
}
