/**
 * Nguồn gợi ý AI cho connection request — logic thuần, không import Express/DB.
 *
 * Một yêu cầu kết nối (hoặc đề xuất của supervisor) chỉ hợp lệ khi counselor
 * thật sự nằm trong một lượt gợi ý AI (`recommendation_runs` +
 * `recommendation_choices`) của ĐÚNG client, ĐÚNG phiên bản đánh giá, và vẫn
 * còn phù hợp với formulation hiện tại. Nhờ vậy client không thể tự bịa
 * `counselorId` và supervisor không thể đề xuất người AI chưa từng chọn.
 */
import {
  CaseFormulationSchema,
  type CaseFormulation,
} from '../../intake/domain/caseFormulation.js';

/** Counselor tối thiểu để đánh giá năng lực tiếp nhận (khớp `MatchableCounselor`). */
export interface MatchableCounselorLike {
  id: string;
  specialty?: string[];
  populationSuitability?: string[];
  crisisCompetent?: boolean;
  /** Mức nghiêm trọng cao nhất counselor sẵn sàng nhận: `mild`..`severe`. */
  maxSeverity?: string | null;
}

/** Dữ liệu intake cần để xét counselor có phù hợp hay không. */
export interface RecommendationIntakeLike {
  formulation: CaseFormulation | null;
  ageGroup?: string | null;
}

export interface RecommendationRunLike {
  id: string;
  clientId: string;
  intakeVersionId: string;
  status: string;
}

export interface RecommendationChoiceLike {
  runId: string;
  counselorId: string;
}

export interface ValidateSourceInput {
  clientId: string;
  counselorId: string;
  /** Phiên bản client chọn gửi kèm (có thể undefined khi dùng lịch sử). */
  intakeVersionId?: string | null;
  recommendationRunId: string;
  run: RecommendationRunLike | null;
  choice: RecommendationChoiceLike | null;
  /** Phiên bản intake đang active của client (nếu biết). */
  currentIntakeVersionId?: string | null;
  /** true → lượt gợi ý phải thuộc phiên bản hiện tại và đã `ready`. */
  requireCurrent: boolean;
}

const SEVERITY_BANDS: Record<string, number> = {
  minimal: 0,
  mild: 1,
  moderate: 2,
  'moderately-severe': 3,
  severe: 4,
};

/**
 * Counselor có đáp ứng được intake không.
 *
 * Rủi ro chưa rõ (`unknown`) hoặc có nguy hiểm tức thời đòi hỏi năng lực khủng
 * hoảng; severity chưa rõ bị coi là mức cao nhất (không bao giờ là "an toàn").
 */
export function supportsIntake(
  counselor: MatchableCounselorLike,
  intake: RecommendationIntakeLike,
): boolean {
  const formulation = intake.formulation;
  if (!formulation) return false;

  if (
    (formulation.riskAssessment.level !== 'low' || formulation.riskAssessment.immediateDanger) &&
    !counselor.crisisCompetent
  ) {
    return false;
  }

  const capacity = SEVERITY_BANDS[(counselor.maxSeverity ?? '').toLowerCase().replace(/_/g, '-')];
  const required = formulation.severity ? SEVERITY_BANDS[formulation.severity] : 4;
  if ((required ?? 4) > (capacity ?? -1)) return false;

  const age = intake.ageGroup;
  const population =
    age === 'adolescent' ? 'adolescents' : age === 'older' ? 'older_adults' : age === 'adult' ? 'adults' : null;
  if (population && !(counselor.populationSuitability ?? []).includes(population)) return false;

  return formulation.suggestedPopulations
    .filter((group) => group !== 'telehealth')
    .every((group) => (counselor.populationSuitability ?? []).includes(group));
}

/**
 * Trả về thông báo lỗi đầu tiên, hoặc `null` nếu nguồn hợp lệ.
 *
 * Thứ tự kiểm tra: tồn tại lượt gợi ý → thuộc client → thuộc phiên bản →
 * còn hiện hành (nếu bắt buộc) → counselor có trong lượt gợi ý.
 */
export function validateRecommendationSource(input: ValidateSourceInput): string | null {
  const { run, choice, requireCurrent } = input;
  if (!run) return 'Không tìm thấy lượt gợi ý AI đã chọn';
  if (run.clientId !== input.clientId) {
    return 'Lượt gợi ý AI không thuộc khách hàng này';
  }
  if (input.intakeVersionId && run.intakeVersionId !== input.intakeVersionId) {
    return 'Lượt gợi ý AI không thuộc phiên bản đánh giá đã chọn';
  }
  if (requireCurrent) {
    if (run.status !== 'ready') {
      return 'Lượt gợi ý AI chưa sẵn sàng để sử dụng';
    }
    if (
      input.currentIntakeVersionId &&
      run.intakeVersionId !== input.currentIntakeVersionId
    ) {
      return 'Lượt gợi ý AI không thuộc phiên bản đánh giá hiện tại';
    }
  }
  if (!choice) {
    return 'Không tìm thấy lựa chọn tham vấn viên trong lượt gợi ý AI';
  }
  if (choice.counselorId !== input.counselorId) {
    return 'Tham vấn viên không nằm trong lượt gợi ý AI đã chọn';
  }
  return null;
}

/** Phiên bản đánh giá cũ (trước khi có `intake_versions`) hoặc request chưa gắn version. */
export function isLegacySource(intakeVersionId: string | null | undefined): boolean {
  return !intakeVersionId || intakeVersionId.startsWith('legacy-');
}

/** Request đang gắn một phiên bản CŨ hơn phiên bản hiện tại của client. */
export function hasNewerIntake(
  requestIntakeVersionId: string | null | undefined,
  currentIntakeVersionId: string | null | undefined,
): boolean {
  if (!currentIntakeVersionId) return false;
  if (!requestIntakeVersionId) return true;
  return requestIntakeVersionId !== currentIntakeVersionId;
}

/** Parse JSON đã lưu; trả `null` thay vì ném lỗi khi hỏng. */
export function parseStoredFormulation(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export interface ReviewIntakeView {
  versionId: string;
  intakeVersionId: string;
  intakeText: string;
  safetyAnswer: string;
  formulation: CaseFormulation | null;
  consentRecordedAt: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface IntakeVersionRowLike {
  id: string;
  intakeText: string;
  safetyAnswer: string;
  consentRecordedAt: string | null;
  formulation: string;
  createdAt: string;
}

/** Shape intake trả cho màn hình duyệt — luôn theo phiên bản của request. */
export function buildReviewIntake(
  row: IntakeVersionRowLike | null | undefined,
): ReviewIntakeView | null {
  if (!row) return null;
  const parsed = CaseFormulationSchema.safeParse(parseStoredFormulation(row.formulation));
  return {
    versionId: row.id,
    intakeVersionId: row.id,
    intakeText: row.intakeText,
    safetyAnswer: row.safetyAnswer,
    formulation: parsed.success ? parsed.data : null,
    consentRecordedAt: row.consentRecordedAt,
    createdAt: row.createdAt,
    completedAt: row.createdAt,
  };
}

/** Chuẩn hoá `page`/`limit` cho lịch sử gợi ý: mặc định 1/10, limit tối đa 100. */
export function normalizePageLimit(
  page?: number | null,
  limit?: number | null,
): { page: number; limit: number } {
  const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page as number)) : 1;
  const rawLimit = Number.isFinite(limit) ? Math.floor(limit as number) : 10;
  return { page: safePage, limit: Math.min(100, Math.max(1, rawLimit)) };
}
