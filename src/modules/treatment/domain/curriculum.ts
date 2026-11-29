/**
 * Curriculum domain logic — pure module, KHONG import TypeORM/Express.
 * Tich hop Provider Guide Appendix B (VA MIRECC 2021).
 *
 * Luu y lam sang: curriculum KHONG chua bai tap soan san — bai tap phu thuoc
 * tung benh nhan, bac si quyet dinh o tung buoi.
 */

import { SEVERITY_RANK, type Severity } from '../../../config/constants.js';
import { normalizeSeverity, phq9SeverityFromScore } from '../../phq9/domain/scoring.js';

export interface CurriculumSession {
  number: number;
  title: string;
  durationMin?: number;
  objectives?: string[];
}

export interface Curriculum {
  id?: string;
  minSeverity: string;
  maxSeverity: string;
  populationSuitability: string[];
  targetSpecialty: string[];
  format?: string;
  sessionCount: number;
  sessions: CurriculumSession[];
  [key: string]: unknown;
}

export interface CurriculumClient {
  phq9Score?: number;
  populations?: string[];
  specialtyNeeded?: string[];
  preferredFormat?: string;
  hasCrisis?: boolean;
  hasSubstanceAbuse?: boolean;
  hasAxisII?: boolean;
}

function rank(severity: string | null | undefined, fallback: number): number {
  const normalized = normalizeSeverity(severity);
  return normalized ? SEVERITY_RANK[normalized] : fallback;
}

/** Client severity nam trong [minSeverity, maxSeverity]? */
export function severityInRange(clientSeverity: string, minSev: string, maxSev: string): boolean {
  const c = rank(clientSeverity, 1);
  const min = rank(minSev, 0);
  const max = rank(maxSev, 4);
  return c >= min && c <= max;
}

/** Client population co overlap voi curriculum population khong? */
export function populationMatches(
  clientPopulations: string[] | undefined,
  curriculumPops: string[] | undefined,
): boolean {
  if (!clientPopulations || clientPopulations.length === 0) return true;
  const pops = curriculumPops ?? [];
  return clientPopulations.some((p) => pops.includes(p));
}

export interface CurriculumValidation {
  valid: boolean;
  reasons: string[];
  warnings: string[];
}

/** Kiem tra curriculum co phu hop cho client khong. */
export function validateCurriculumForClient(
  curriculum: Curriculum,
  client: CurriculumClient,
): CurriculumValidation {
  const reasons: string[] = [];
  const warnings: string[] = [];

  if (client?.hasCrisis) {
    reasons.push('Thân chủ đang trong tình trạng khủng hoảng. Cần thống nhất kế hoạch an toàn trước.');
  }

  const clientSeverity =
    client?.phq9Score != null ? phq9SeverityFromScore(client.phq9Score).severity : 'mild';

  if (!severityInRange(clientSeverity, curriculum.minSeverity, curriculum.maxSeverity)) {
    reasons.push(
      `Muc do nghiem trong cua client (${clientSeverity}) nam ngoai pham vi curriculum ` +
        `(${curriculum.minSeverity}-${curriculum.maxSeverity}).`,
    );
  }

  if (
    client?.populations &&
    client.populations.length > 0 &&
    !populationMatches(client.populations, curriculum.populationSuitability)
  ) {
    reasons.push('Thân chủ không thuộc nhóm đối tượng phù hợp của chương trình.');
  }

  if (client?.hasSubstanceAbuse) {
    warnings.push('Thân chủ có vấn đề sử dụng chất kích thích. Cân nhắc chương trình chuyên biệt.');
  }
  if (client?.hasAxisII) {
    warnings.push(
      'Thân chủ có dấu hiệu rối loạn nhân cách (trục II). CBT ngắn hạn có thể cần điều chỉnh.',
    );
  }

  return { valid: reasons.length === 0, reasons, warnings };
}

/** Diem curriculum cho client, 0-100. Severity 40 + specialty 30 + pop 20 + format 10. */
export function scoreCurriculumForClient(curriculum: Curriculum, client: CurriculumClient): number {
  const clientSeverity: Severity =
    client?.phq9Score != null ? phq9SeverityFromScore(client.phq9Score).severity : 'mild';

  let score = 0;

  if (severityInRange(clientSeverity, curriculum.minSeverity, curriculum.maxSeverity)) {
    score += 40;
  } else {
    const clientRank = rank(clientSeverity, 1);
    const minRank = rank(curriculum.minSeverity, 0);
    const maxRank = rank(curriculum.maxSeverity, 4);
    if (clientRank < minRank) score += 15;
    else if (clientRank > maxRank) score += 10;
  }

  const clientSpecialties = (client?.specialtyNeeded ?? []).map((s) => s.toLowerCase());
  const overlap = (curriculum.targetSpecialty ?? []).filter((s) =>
    clientSpecialties.some((cs) => s.toLowerCase().includes(cs) || cs.includes(s.toLowerCase())),
  ).length;
  if (overlap >= 2) score += 30;
  else if (overlap === 1) score += 20;
  else if (clientSpecialties.length === 0) score += 15;
  else score += 5;

  if (populationMatches(client?.populations, curriculum.populationSuitability)) {
    score += 20;
  }

  if (client?.preferredFormat && curriculum.format === client.preferredFormat) {
    score += 10;
  } else if (!client?.preferredFormat) {
    score += 5;
  }

  return Math.min(100, Math.round(score));
}

export interface CurriculumRecommendation {
  curriculum: Curriculum;
  score: number;
  validation: CurriculumValidation;
}

/** Top N curriculum, sorted by match score. */
export function recommendCurricula(
  curricula: readonly Curriculum[],
  client: CurriculumClient,
  limit = 3,
): CurriculumRecommendation[] {
  return curricula
    .map((c) => ({
      curriculum: c,
      score: scoreCurriculumForClient(c, client),
      validation: validateCurriculumForClient(c, client),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Lay objectives cua mot session theo so. */
export function extractSessionObjectives(curriculum: Curriculum, sessionNumber: number): string[] {
  const session = (curriculum.sessions ?? []).find((s) => s.number === sessionNumber);
  return session?.objectives ?? [];
}

export interface CompletedSession {
  sessionNumber: number;
  status: string;
}

const COMPLETED_STATUSES = new Set(['submitted', 'graded', 'completed']);

/** Tim buoi tiep theo. KHONG goi y bai tap: giao trinh khong soan san homework. */
export function nextSessionAfter(
  curriculum: Curriculum,
  completedSessions: readonly CompletedSession[],
): { nextSession: number; reason: string } {
  const completedNums = new Set(
    (completedSessions ?? [])
      .filter((s) => COMPLETED_STATUSES.has(s.status))
      .map((s) => s.sessionNumber),
  );

  const nextSession = (curriculum.sessions ?? []).find((s) => !completedNums.has(s.number));

  if (!nextSession) {
    return {
      nextSession: curriculum.sessionCount,
      reason: 'Tất cả các buổi đã hoàn thành. Có thể chuyển sang các buổi tự quản lý.',
    };
  }

  return {
    nextSession: nextSession.number,
    reason: `Buổi ${nextSession.number} - ${nextSession.title}`,
  };
}

/** % completion cua curriculum. */
export function calculateCurriculumProgress(
  curriculum: Curriculum,
  completedSessions: readonly CompletedSession[],
): number {
  const total = curriculum.sessionCount || curriculum.sessions?.length || 1;
  const completed = (completedSessions ?? []).filter(
    (s) => s.status === 'completed' || s.status === 'graded',
  ).length;
  return Math.min(100, Math.round((completed / total) * 100));
}

/**
 * Tinh % tien do cua 1 enrollment tu so buoi da hoan thanh.
 *
 * Phase E — `enrollments.progress` truoc day chi duoc set `0` luc enroll va
 * khong bao gio cap nhat lai, nen benh nhan luon thay 0% du da hoc xong nhieu
 * buoi. Ham nay la nguon su that cho ca service (ghi DB) va test.
 *
 * @param totalSessions - tong so buoi cua curriculum (>= 1).
 * @param completedSessions - so buoi da hoan thanh.
 * @returns phan tram (0..100).
 */
export function enrollmentProgressPercent(
  totalSessions: number,
  completedSessions: number,
): number {
  const total = Math.max(1, Math.trunc(totalSessions) || 1);
  const completed = Math.max(0, Math.trunc(completedSessions) || 0);
  if (completed >= total) return 100;
  return Math.round((completed / total) * 100);
}

/**
 * Trang thai enrollment sau khi tinh lai tien do.
 *
 * Dat 100% -> `completed`. Nguoc lai giu nguyen trang thai hien tai
 * (`active` / `paused` / `dropped`) — khong tu hoi sinh buoi dang `paused`.
 */
export function enrollmentStatusAfterProgress(
  currentStatus: string,
  progress: number,
): 'active' | 'completed' | 'paused' | 'dropped' {
  if (currentStatus === 'dropped') return 'dropped';
  if (progress >= 100) return 'completed';
  if (currentStatus === 'paused' || currentStatus === 'dropped' || currentStatus === 'completed') {
    return currentStatus;
  }
  return 'active';
}

export interface SessionCountRecommendation {
  recommended: number;
  min: number;
  max: number;
  reason: string;
}

/** So buoi toi uu theo PHQ-9 severity. */
export function recommendSessionCount(
  phq9Score: number,
  population = 'adults',
): SessionCountRecommendation {
  const severity = phq9SeverityFromScore(phq9Score || 0).severity;
  void population;

  switch (severity) {
    case 'minimal':
    case 'mild':
      return { recommended: 4, min: 4, max: 6, reason: 'Mức độ nhẹ: 4–6 buổi là đủ' };
    case 'moderate':
      return {
        recommended: 8,
        min: 6,
        max: 8,
        reason: 'Mức độ trung bình: 6–8 buổi theo mô hình CBT ngắn hạn',
      };
    case 'moderately-severe':
      return { recommended: 10, min: 8, max: 12, reason: 'Mức độ trung bình nặng: 8–12 buổi' };
    case 'severe':
      return {
        recommended: 12,
        min: 10,
        max: 14,
        reason: 'Mức độ nặng: 10–14 buổi và cân nhắc dùng thuốc',
      };
  }
}
