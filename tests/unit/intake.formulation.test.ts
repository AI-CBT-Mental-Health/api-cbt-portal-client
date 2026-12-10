/**
 * Intake 5P — overlay an toàn và đọc formulation đã lưu.
 *
 * Trọng tâm: câu trả lời an toàn của client chỉ được NÂNG mức rủi ro, không
 * bao giờ hạ mức AI đã xác lập. `unsure` = chưa rõ, KHÔNG phải an toàn.
 */
import { describe, expect, it } from 'vitest';

import { IntakeService, applySafetyOverlay } from '../../src/modules/intake/application/IntakeService.js';
import type { CaseFormulation } from '../../src/modules/intake/domain/caseFormulation.js';
import { CaseFormulationSchema } from '../../src/modules/intake/domain/caseFormulation.js';
import { fakeIntakeDb } from './helpers/fakeIntakeDb.js';

const FORMULATION: CaseFormulation = {
  presentingProblems: ['Mất ngủ gần đây'],
  predisposingFactors: [],
  precipitatingFactors: ['Áp lực công việc'],
  perpetuatingFactors: ['Né tránh công việc'],
  protectiveFactors: ['Gia đình'],
  cbtHypothesis: null,
  riskAssessment: { level: 'low', rationale: 'Không thấy dấu hiệu tự hại.', immediateDanger: false },
  suggestedSpecialties: ['Lo âu'],
  suggestedPopulations: ['adults'],
  severity: 'mild',
  missingInformation: [],
};

describe('applySafetyOverlay', () => {
  it('yes nâng lên high + immediateDanger bất kể AI nói gì', () => {
    const overlaid = applySafetyOverlay(FORMULATION, 'yes');
    expect(overlaid.riskAssessment.level).toBe('high');
    expect(overlaid.riskAssessment.immediateDanger).toBe(true);
  });

  it('unsure không hạ moderate xuống unknown', () => {
    const formulation = {
      ...FORMULATION,
      riskAssessment: { level: 'moderate' as const, rationale: 'Có dấu hiệu.', immediateDanger: false },
    };
    const overlaid = applySafetyOverlay(formulation, 'unsure');
    expect(overlaid.riskAssessment.level).toBe('moderate');
  });

  it('unsure không hạ high (kể cả immediateDanger) xuống unknown', () => {
    const formulation = {
      ...FORMULATION,
      riskAssessment: { level: 'high' as const, rationale: 'Có dấu hiệu.', immediateDanger: true },
    };
    const overlaid = applySafetyOverlay(formulation, 'unsure');
    expect(overlaid.riskAssessment.level).toBe('high');
    expect(overlaid.riskAssessment.immediateDanger).toBe(true);
  });

  it('unsure nâng low thành unknown (chưa rõ, không phải an toàn)', () => {
    const overlaid = applySafetyOverlay(FORMULATION, 'unsure');
    expect(overlaid.riskAssessment.level).toBe('unknown');
    expect(overlaid.riskAssessment.immediateDanger).toBe(false);
  });

  it('unsure giữ unknown là unknown', () => {
    const formulation = {
      ...FORMULATION,
      riskAssessment: { level: 'unknown' as const, rationale: 'Thiếu dữ kiện.', immediateDanger: false },
    };
    expect(applySafetyOverlay(formulation, 'unsure').riskAssessment.level).toBe('unknown');
  });

  it('no giữ nguyên mức rủi ro do AI đánh giá', () => {
    const formulation = {
      ...FORMULATION,
      riskAssessment: { level: 'moderate' as const, rationale: 'Có dấu hiệu.', immediateDanger: false },
    };
    expect(applySafetyOverlay(formulation, 'no').riskAssessment.level).toBe('moderate');
  });

  it('không ghi đè rationale của AI', () => {
    expect(applySafetyOverlay(FORMULATION, 'yes').riskAssessment.rationale).toBe(
      'Không thấy dấu hiệu tự hại.',
    );
  });

  it('kết quả sau overlay vẫn thoả CaseFormulationSchema', () => {
    for (const answer of ['no', 'yes', 'unsure'] as const) {
      expect(CaseFormulationSchema.safeParse(applySafetyOverlay(FORMULATION, answer)).success).toBe(
        true,
      );
    }
  });

  it('không mutate formulation gốc', () => {
    const snapshot = structuredClone(FORMULATION);
    applySafetyOverlay(FORMULATION, 'yes');
    expect(FORMULATION).toEqual(snapshot);
  });
});

describe('IntakeService.submit — overlay được áp trước khi lưu', () => {
  it('yes được lưu xuống DB dưới dạng high + immediateDanger', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'yes',
      consentRecordedAt: '2026-12-01T00:00:00Z',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    const saved = JSON.parse(String(fake.tables.intakeVersions[0]!.formulation)) as CaseFormulation;
    expect(saved.riskAssessment.level).toBe('high');
    expect(saved.riskAssessment.immediateDanger).toBe(true);
    expect(CaseFormulationSchema.safeParse(saved).success).toBe(true);
  });
});

describe('IntakeService — đọc formulation hỏng', () => {
  it('JSON hỏng trả null thay vì object thiếu field', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [
        {
          id: 'ci-1',
          clientId: 'c-1',
          completedAt: '2026-12-01T00:00:00Z',
          formulation: '{khong-phai-json',
        },
      ],
    });
    const service = new IntakeService(fake.db);

    expect((await service.findByClientId('c-1'))?.formulation).toBeNull();
  });

  it('JSON đúng cú pháp nhưng sai shape trả null', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [
        {
          id: 'ci-1',
          clientId: 'c-1',
          completedAt: '2026-12-01T00:00:00Z',
          formulation: JSON.stringify({ riskAssessment: { level: 'low' } }),
        },
      ],
    });
    const service = new IntakeService(fake.db);

    expect((await service.findByClientId('c-1'))?.formulation).toBeNull();
  });

  it('formulation vi phạm bất biến domain (immediateDanger nhưng low) bị loại', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [
        {
          id: 'ci-1',
          clientId: 'c-1',
          completedAt: '2026-12-01T00:00:00Z',
          formulation: JSON.stringify({
            ...FORMULATION,
            riskAssessment: { level: 'low', rationale: 'Không rõ', immediateDanger: true },
          }),
        },
      ],
    });
    const service = new IntakeService(fake.db);

    expect((await service.findByClientId('c-1'))?.formulation).toBeNull();
  });

  it('formulation hợp lệ được parse đầy đủ', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [
        {
          id: 'ci-1',
          clientId: 'c-1',
          completedAt: '2026-12-01T00:00:00Z',
          formulation: JSON.stringify(FORMULATION),
        },
      ],
    });
    const service = new IntakeService(fake.db);

    expect((await service.findByClientId('c-1'))?.formulation).toEqual(FORMULATION);
  });
});
