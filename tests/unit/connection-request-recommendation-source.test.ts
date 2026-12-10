/**
 * Hợp đồng nguồn gợi ý AI cho connection request.
 *
 * Một yêu cầu kết nối chỉ được tạo/đề xuất khi counselor thật sự nằm trong
 * lượt gợi ý AI của ĐÚNG client, ĐÚNG phiên bản đánh giá, và vẫn còn phù hợp
 * với formulation hiện tại.
 */
import { describe, expect, it } from 'vitest';

import {
  buildReviewIntake,
  hasNewerIntake,
  isLegacySource,
  normalizePageLimit,
  parseStoredFormulation,
  supportsIntake,
  validateRecommendationSource,
} from '../../src/modules/connection-requests/domain/recommendationSource.js';
import type { CaseFormulation } from '../../src/modules/intake/domain/caseFormulation.js';

const formulation = (overrides: Partial<CaseFormulation> = {}): CaseFormulation => ({
  presentingProblems: ['Lo âu'],
  predisposingFactors: [],
  precipitatingFactors: [],
  perpetuatingFactors: [],
  protectiveFactors: [],
  cbtHypothesis: null,
  riskAssessment: { level: 'low', rationale: 'Không có dấu hiệu nguy hiểm.', immediateDanger: false },
  suggestedSpecialties: ['Lo âu'],
  suggestedPopulations: ['adults'],
  severity: 'moderate',
  missingInformation: [],
  ...overrides,
});

const counselor = (overrides: Record<string, unknown> = {}) => ({
  id: 'ther-1',
  specialty: ['Lo âu'],
  populationSuitability: ['adults'],
  crisisCompetent: true,
  maxSeverity: 'severe',
  ...overrides,
});

describe('supportsIntake', () => {
  it('từ chối khi chưa có formulation', () => {
    expect(supportsIntake(counselor(), { formulation: null })).toBe(false);
  });

  it('yêu cầu năng lực khủng hoảng khi risk không phải low hoặc có nguy hiểm tức thời', () => {
    const intake = {
      formulation: formulation({
        riskAssessment: { level: 'unknown', rationale: 'Thiếu dữ kiện', immediateDanger: false },
      }),
    };
    expect(supportsIntake(counselor({ crisisCompetent: false }), intake)).toBe(false);
    expect(supportsIntake(counselor({ crisisCompetent: true }), intake)).toBe(true);
  });

  it('không coi severity chưa rõ là an toàn cho hồ sơ năng lực hạn chế', () => {
    const intake = { formulation: formulation({ severity: null }) };
    expect(supportsIntake(counselor({ maxSeverity: 'mild' }), intake)).toBe(false);
    expect(supportsIntake(counselor({ maxSeverity: 'severe' }), intake)).toBe(true);
  });

  it('so sánh severity theo bậc chứ không theo thứ tự chuỗi', () => {
    const intake = { formulation: formulation({ severity: 'severe' }) };
    expect(supportsIntake(counselor({ maxSeverity: 'mild' }), intake)).toBe(false);
    expect(supportsIntake(counselor({ maxSeverity: 'moderate' }), intake)).toBe(false);
    expect(supportsIntake(counselor({ maxSeverity: 'severe' }), intake)).toBe(true);
  });

  it('lọc theo nhóm tuổi và nhóm dân số formulation gợi ý', () => {
    const intake = {
      formulation: formulation({ suggestedPopulations: ['adolescents', 'telehealth'] }),
      ageGroup: 'adolescent',
    };
    expect(supportsIntake(counselor({ populationSuitability: ['adults'] }), intake)).toBe(false);
    expect(
      supportsIntake(counselor({ populationSuitability: ['adolescents'] }), intake),
    ).toBe(true);
  });
});

describe('validateRecommendationSource', () => {
  const run = { id: 'run-1', clientId: 'client-1', intakeVersionId: 'iv-1', status: 'ready' };
  const choice = { runId: 'run-1', counselorId: 'ther-1' };
  const base = {
    clientId: 'client-1',
    counselorId: 'ther-1',
    intakeVersionId: 'iv-1',
    recommendationRunId: 'run-1',
    run,
    choice,
    currentIntakeVersionId: 'iv-1',
    requireCurrent: true,
  };

  it('chấp nhận nguồn hợp lệ thuộc đúng client, phiên bản, counselor', () => {
    expect(validateRecommendationSource(base)).toBeNull();
  });

  it('từ chối khi không tìm thấy lượt gợi ý', () => {
    expect(validateRecommendationSource({ ...base, run: null })).toContain('lượt gợi ý');
  });

  it('từ chối lượt gợi ý của client khác', () => {
    expect(validateRecommendationSource({ ...base, run: { ...run, clientId: 'client-2' } })).toContain(
      'không thuộc khách hàng',
    );
  });

  it('từ chối khi phiên bản đánh giá của lượt gợi ý không khớp', () => {
    expect(
      validateRecommendationSource({ ...base, run: { ...run, intakeVersionId: 'iv-2' } }),
    ).toContain('phiên bản đánh giá');
  });

  it('từ chối khi lượt gợi ý không thuộc phiên bản hiện tại và requireCurrent', () => {
    expect(validateRecommendationSource({ ...base, currentIntakeVersionId: 'iv-2' })).toContain(
      'hiện tại',
    );
  });

  it('bỏ qua kiểm tra current khi requireCurrent=false (dùng lịch sử)', () => {
    expect(
      validateRecommendationSource({
        ...base,
        currentIntakeVersionId: 'iv-2',
        requireCurrent: false,
      }),
    ).toBeNull();
  });

  it('từ chối lượt gợi ý chưa sẵn sàng khi requireCurrent', () => {
    expect(
      validateRecommendationSource({ ...base, run: { ...run, status: 'superseded' } }),
    ).toContain('sẵn sàng');
  });

  it('từ chối khi counselor không nằm trong lượt gợi ý', () => {
    expect(validateRecommendationSource({ ...base, choice: null })).toContain('lựa chọn');
    expect(
      validateRecommendationSource({ ...base, choice: { ...choice, counselorId: 'ther-2' } }),
    ).toContain('không nằm trong');
  });
});

describe('review intake helpers', () => {
  it('legacySource=true khi request không có version hoặc version legacy', () => {
    expect(isLegacySource(null)).toBe(true);
    expect(isLegacySource(undefined)).toBe(true);
    expect(isLegacySource('legacy-ci-1')).toBe(true);
    expect(isLegacySource('iv-1')).toBe(false);
  });

  it('hasNewerIntake so sánh version của request với version hiện tại', () => {
    expect(hasNewerIntake('iv-1', 'iv-1')).toBe(false);
    expect(hasNewerIntake('iv-1', 'iv-2')).toBe(true);
    expect(hasNewerIntake('iv-1', null)).toBe(false);
    expect(hasNewerIntake(null, 'iv-2')).toBe(true);
    expect(hasNewerIntake(null, null)).toBe(false);
  });

  it('parseStoredFormulation trả null với JSON hỏng thay vì ném lỗi', () => {
    expect(parseStoredFormulation('{"a":1}')).toEqual({ a: 1 });
    expect(parseStoredFormulation('not-json')).toBeNull();
    expect(parseStoredFormulation(null)).toBeNull();
  });

  it('buildReviewIntake expose versionId/intakeVersionId và completedAt', () => {
    const view = buildReviewIntake({
      id: 'iv-1',
      clientId: 'client-1',
      intakeText: 'Câu chuyện',
      safetyAnswer: 'no',
      consentRecordedAt: '2026-12-01T00:00:00.000Z',
      formulation: JSON.stringify(formulation()),
      createdAt: '2026-12-02T00:00:00.000Z',
    });
    expect(view).toMatchObject({
      versionId: 'iv-1',
      intakeVersionId: 'iv-1',
      intakeText: 'Câu chuyện',
      safetyAnswer: 'no',
      consentRecordedAt: '2026-12-01T00:00:00.000Z',
      createdAt: '2026-12-02T00:00:00.000Z',
      completedAt: '2026-12-02T00:00:00.000Z',
    });
    expect(view?.formulation).toEqual(formulation());
    expect(buildReviewIntake(null)).toBeNull();
  });

  it('normalizePageLimit áp mặc định và chặn biên', () => {
    expect(normalizePageLimit()).toEqual({ page: 1, limit: 10 });
    expect(normalizePageLimit(0, 0)).toEqual({ page: 1, limit: 1 });
    expect(normalizePageLimit(2, 500)).toEqual({ page: 2, limit: 100 });
    expect(normalizePageLimit(3, 25)).toEqual({ page: 3, limit: 25 });
  });
});
