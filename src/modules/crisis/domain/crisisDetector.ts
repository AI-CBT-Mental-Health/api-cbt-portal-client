/**
 * Crisis detector — keyword scan tieng Viet + sentiment cue.
 *
 * Pure module: KHONG import TypeORM/Express. Hotline duoc inject.
 *
 * KHUYEN NGH: nguoi dung nhap co dau, nhung keyword duoc viet KHONG dau va
 * ca hai deu duoc chuan hoa bang `foldDiacritics()` truoc khi so sanh.
 */

import {
  escalateToEmergency,
  suggestHotlines,
  type CrisisSeverity,
  type EscalationAction,
  type EscalationContext,
  type Hotline,
} from '../../safety-plan/domain/safetyPlan.js';

export const HIGH_RISK_KEYWORDS = [
  'tu tu',
  'tu sat',
  'ket thuc',
  'chet',
  'khong muon song',
  'giet minh',
  'tu lam hai',
  'tu hai',
  'tu gay thuong',
  'cat tay',
  'nhay lau',
  'uong thuoc',
  'treo co',
  'tu dot',
  'dam minh',
  'nhay cau',
  'nhay song',
  'khong dang song',
  'than chet',
  'muon chet',
] as const;

export const MEDIUM_RISK_KEYWORDS = [
  'khong con y nghia',
  'vo vong',
  'tuyet vong',
  'chan doi',
  'met moi voi moi thu',
  'muon bien mat',
  'khong ai hieu minh',
  'co don qua',
  'tai sao phai song',
  'buong bo',
  'dau hang',
  'bat luc',
  'khong con duong',
] as const;

export const LOW_RISK_KEYWORDS = [
  'buon',
  'lo lang',
  'cang thang',
  'mat ngu',
  'met',
  'ap luc',
] as const;

export type CrisisRecommendation = 'normal-matching' | 'priority-matching' | 'crisis-hotline';

/**
 * Bo dau tieng Viet + chuan hoa. "tự tử" va "tu tu" phai khop nhau,
 * neu khong mau tin nguoi dung nhap co dau se khong bao gio match.
 */
const COMBINING_MARKS = new RegExp('[\\u0300-\\u036f]', 'g');

/**
 * Bo dau tieng Viet + chuan hoa. "tự tử" va "tu tu" phai khop nhau,
 * neu khong mau tin nguoi dung nhap co dau se khong bao gio match.
 */
export function foldDiacritics(value: string): string {
  return value
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export interface FlaggedTerm {
  term: string;
  severity: Exclude<CrisisSeverity, 'none'>;
}

export interface CrisisDetection {
  severity: CrisisSeverity;
  flaggedTerms: string[];
  recommendation: CrisisRecommendation;
  actions: EscalationAction[];
  hotlines: Hotline[];
  /** Khi true: chan nguoi dung tiep tuc dung chat/intake. */
  hardBlock: boolean;
  /**
   * Id cua Alert da tao, chi co khi severity = high|medium va request den
   * `/crisis/detect` (route tu gan, khong phai ket qua don thuan cua domain).
   */
  alertId?: string;
}

export interface CrisisDetectorOptions extends EscalationContext {
  hotlines?: readonly Hotline[];
}

/** Quet text, tra ve ket qua detect crisis. */
export function detectCrisis(text: string, options: CrisisDetectorOptions = {}): CrisisDetection {
  const lower = foldDiacritics(text || '');
  const flagged: FlaggedTerm[] = [];

  for (const keyword of HIGH_RISK_KEYWORDS) {
    if (lower.includes(keyword)) flagged.push({ term: keyword, severity: 'high' });
  }
  for (const keyword of MEDIUM_RISK_KEYWORDS) {
    if (lower.includes(keyword)) flagged.push({ term: keyword, severity: 'medium' });
  }
  for (const keyword of LOW_RISK_KEYWORDS) {
    if (lower.includes(keyword)) flagged.push({ term: keyword, severity: 'low' });
  }

  let severity: CrisisSeverity = 'none';
  let recommendation: CrisisRecommendation = 'normal-matching';

  if (flagged.some((f) => f.severity === 'high')) {
    severity = 'high';
    recommendation = 'crisis-hotline';
  } else if (flagged.some((f) => f.severity === 'medium')) {
    severity = 'medium';
    recommendation = 'priority-matching';
  } else if (flagged.length > 0) {
    severity = 'low';
    recommendation = 'normal-matching';
  }

  const actions = escalateToEmergency(severity, options);
  const hotlines = severity === 'none' ? [] : suggestHotlines(options.hotlines ?? [], options);

  return {
    severity,
    flaggedTerms: flagged.map((f) => f.term),
    recommendation,
    actions,
    hotlines,
    hardBlock: severity === 'high',
  };
}

export interface Phq9CrisisInput {
  score: number;
  crisis: boolean;
}

/** PHQ-9 hard-block khi Q9 >= 1 hoac tong >= 15. */
export function shouldHardBlockFromPhq(phqResult: Phq9CrisisInput | null | undefined): boolean {
  if (!phqResult) return false;
  return phqResult.crisis || phqResult.score >= 15;
}

/** Gop nhieu doan text roi detect mot lan. */
export function detectCrisisFromMultiple(
  texts: readonly (string | null | undefined)[],
  options: CrisisDetectorOptions = {},
): CrisisDetection {
  const combined = texts.filter((t): t is string => Boolean(t)).join(' ');
  return detectCrisis(combined, options);
}
