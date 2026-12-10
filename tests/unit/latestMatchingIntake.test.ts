/**
 * Intake dùng cho matcher + cổng "đã hoàn tất đánh giá".
 *
 * `hasCompleted` không được chỉ nhìn cờ `completedAt`: dòng có thể hoàn tất
 * nhưng formulation hỏng/không có, hoặc trỏ tới version thiếu. Khi đó chat
 * giám sát và matcher sẽ chạy trên dữ liệu không dùng được cho lâm sàng.
 *
 * Vì vậy chỉ tính là hoàn tất khi `completedAt` có, `formulation` parse được
 * đúng schema, và `versionId` trỏ tới một dòng `intake_versions` tồn tại.
 */
import { describe, expect, it } from 'vitest';

import { IntakeService } from '../../src/modules/intake/application/IntakeService.js';
import { fakeIntakeDb } from './helpers/fakeIntakeDb.js';

const FORMULATION = {
  presentingProblems: ['Mất ngủ'],
  predisposingFactors: [],
  precipitatingFactors: [],
  perpetuatingFactors: [],
  protectiveFactors: [],
  cbtHypothesis: null,
  riskAssessment: { level: 'low' as const, rationale: 'ok', immediateDanger: false },
  suggestedSpecialties: ['Lo âu'],
  suggestedPopulations: ['adults' as const],
  severity: 'mild' as const,
  missingInformation: [],
};

const VERSION = {
  id: 'iv-1',
  clientId: 'client-1',
  intakeText: 'Lo âu',
  safetyAnswer: 'no',
  consentRecordedAt: '2026-11-25T00:00:00Z',
  formulation: JSON.stringify(FORMULATION),
  createdAt: '2026-11-25T00:00:00Z',
};

function activeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ci-1',
    clientId: 'client-1',
    versionId: 'iv-1',
    intakeText: 'Lo âu',
    completedAt: '2026-11-25T00:00:00Z',
    formulation: JSON.stringify(FORMULATION),
    createdAt: '2026-11-25T00:00:00Z',
    updatedAt: '2026-11-25T00:00:00Z',
    ...overrides,
  };
}

describe('hasCompleted — cần formulation hợp lệ và version tồn tại', () => {
  it('true khi có formulation hợp lệ và version tồn tại', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [activeRow()],
      intakeVersions: [VERSION],
    });
    const service = new IntakeService(fake.db);

    expect(await service.hasCompleted('client-1')).toBe(true);
  });

  it('false khi completedAt null', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [activeRow({ completedAt: null })],
      intakeVersions: [VERSION],
    });
    const service = new IntakeService(fake.db);

    expect(await service.hasCompleted('client-1')).toBe(false);
  });

  it('false khi formulation thiếu hoặc hỏng', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [activeRow({ formulation: '{"riskAssessment":{"level":"low"}}' })],
      intakeVersions: [VERSION],
    });
    const service = new IntakeService(fake.db);

    expect(await service.hasCompleted('client-1')).toBe(false);
  });

  it('false khi versionId không trỏ tới version nào', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [activeRow({ versionId: 'iv-missing' })],
      intakeVersions: [VERSION],
    });
    const service = new IntakeService(fake.db);

    expect(await service.hasCompleted('client-1')).toBe(false);
  });

  it('false khi chưa có intake', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    expect(await service.hasCompleted('client-1')).toBe(false);
  });
});

describe('findLatestForMatching', () => {
  it('trả formulation đã lưu, không suy lại từ dữ liệu khác', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [activeRow()],
      intakeVersions: [VERSION],
    });
    const service = new IntakeService(fake.db);

    const result = await service.findLatestForMatching('client-1');

    expect(result?.formulation).toEqual(FORMULATION);
    expect(result?.versionId).toBe('iv-1');
  });

  it('chưa có intake thì trả null', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    expect(await service.findLatestForMatching('client-1')).toBeNull();
  });

  it('bỏ qua dòng đã xoá mềm', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [activeRow({ deletedAt: '2026-12-01T00:00:00Z' })],
      intakeVersions: [VERSION],
    });
    const service = new IntakeService(fake.db);

    expect(await service.findLatestForMatching('client-1')).toBeNull();
  });
});
