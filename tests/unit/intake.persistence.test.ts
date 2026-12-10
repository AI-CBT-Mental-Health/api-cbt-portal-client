/**
 * Intake — persistence: version bất biến, upsert active, supersede run, transaction.
 *
 * Mọi ghi của `submit()` phải nằm trong MỘT transaction serializable:
 * - chèn một dòng `intake_versions` mới (không sửa version cũ),
 * - upsert dòng active duy nhất ở `client_intakes`,
 * - đánh dấu `superseded` các `recommendation_runs` cũ còn `ready`/`no_match`.
 *
 * Nếu một bước lỗi, cả ba phải rollback cùng nhau.
 */
import { describe, expect, it } from 'vitest';

import { IntakeService } from '../../src/modules/intake/application/IntakeService.js';
import type { SubmitIntakeInput } from '../../src/modules/intake/application/IntakeService.js';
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

function input(overrides: Partial<SubmitIntakeInput> = {}): SubmitIntakeInput {
  return {
    intakeText: 'Mình mệt mỏi lâu rồi.',
    safetyAnswer: 'no',
    consentRecordedAt: '2026-12-01T00:00:00Z',
    ageGroup: 'adult',
    formulation: FORMULATION,
    ...overrides,
  };
}

describe('SubmitIntakeInput — không còn field PHQ của luồng cũ', () => {
  it('kiểu input KHÔNG có phq9Score / answers / phq9Crisis', () => {
    const value = input();
    expect('phq9Score' in value).toBe(false);
    expect('answers' in value).toBe(false);
    expect('phq9Crisis' in value).toBe(false);
  });

  it('service bỏ qua field lạ, không ghi chúng xuống DB', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    await service.submit('c-1', {
      ...input(),
      ...({ phq9Score: 27, answers: { q1: 3 }, phq9Crisis: true } as Record<string, unknown>),
    } as SubmitIntakeInput);

    for (const operation of fake.operations) {
      expect(operation.values).not.toHaveProperty('phq9Score');
      expect(operation.values).not.toHaveProperty('answers');
      expect(operation.values).not.toHaveProperty('phq9Crisis');
    }
  });
});

describe('IntakeService.submit — version bất biến', () => {
  it('mỗi lần nộp tạo một version MỚI, version cũ giữ nguyên', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    await service.submit('c-1', input({ intakeText: 'Lần một, mình lo âu nhiều.' }));
    const firstVersion = { ...fake.tables.intakeVersions[0] };
    await service.submit('c-1', input({ intakeText: 'Lần hai, mình đỡ hơn một chút.' }));

    expect(fake.tables.intakeVersions).toHaveLength(2);
    expect(fake.tables.intakeVersions[0]).toEqual(firstVersion);
    expect(fake.tables.intakeVersions[1]).not.toEqual(firstVersion);
    expect(fake.tables.intakeVersions[1]!.id).not.toBe(firstVersion.id);
  });

  it('mỗi version ghi consent của CHÍNH lần nộp đó', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    await service.submit('c-1', input({ consentRecordedAt: '2026-11-01T00:00:00Z' }));
    await service.submit('c-1', input({ consentRecordedAt: '2026-12-05T00:00:00Z' }));

    expect(fake.tables.intakeVersions.map((row) => row.consentRecordedAt)).toEqual([
      '2026-11-01T00:00:00Z',
      '2026-12-05T00:00:00Z',
    ]);
  });

  it('version lưu formulation đã overlay dưới dạng JSON chuỗi', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    await service.submit('c-1', input({ safetyAnswer: 'yes' }));

    const stored = JSON.parse(String(fake.tables.intakeVersions[0]!.formulation)) as typeof FORMULATION;
    expect(stored.riskAssessment).toMatchObject({ level: 'high', immediateDanger: true });
  });
});

describe('IntakeService.submit — upsert dòng active', () => {
  it('nộp nhiều lần vẫn chỉ có MỘT dòng client_intakes, trỏ version mới nhất', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    const first = await service.submit('c-1', input());
    const second = await service.submit('c-1', input({ safetyAnswer: 'yes' }));

    expect(fake.tables.clientIntakes).toHaveLength(1);
    expect(fake.tables.clientIntakes[0]!.id).toBe(first.id);
    expect(second.versionId).toBe(fake.tables.intakeVersions[1]!.id);
    expect(fake.tables.clientIntakes[0]!.versionId).toBe(second.versionId);
  });

  it('hồi sinh dòng đã xoá mềm thay vì INSERT thêm (unique client_id)', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [
        {
          id: 'ci-1',
          clientId: 'c-1',
          versionId: 'iv-old',
          intakeText: 'Cũ',
          deletedAt: '2026-12-01T00:00:00Z',
          createdAt: '2026-11-01T00:00:00Z',
          updatedAt: '2026-11-01T00:00:00Z',
        },
      ],
    });
    const service = new IntakeService(fake.db);

    await service.submit('c-1', input());

    expect(fake.tables.clientIntakes).toHaveLength(1);
    expect(fake.tables.clientIntakes[0]!.deletedAt).toBeNull();
    expect(fake.tables.clientIntakes[0]!.id).toBe('ci-1');
  });

  it('consent trên dòng active phản ánh lần đồng ý gần nhất', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    await service.submit('c-1', input({ consentRecordedAt: '2026-11-01T00:00:00Z' }));
    await service.submit('c-1', input({ consentRecordedAt: '2026-12-05T00:00:00Z' }));

    expect(fake.tables.clientIntakes[0]!.consentRecordedAt).toBe('2026-12-05T00:00:00Z');
  });
});

describe('IntakeService.submit — supersede recommendation run cũ', () => {
  it('run ready/no_match của client chuyển superseded, run khác giữ nguyên', async () => {
    const fake = fakeIntakeDb({
      recommendationRuns: [
        { id: 'run-ready', clientId: 'c-1', intakeVersionId: 'iv-old', status: 'ready' },
        { id: 'run-no-match', clientId: 'c-1', intakeVersionId: 'iv-old', status: 'no_match' },
        { id: 'run-failed', clientId: 'c-1', intakeVersionId: 'iv-old', status: 'failed' },
        { id: 'run-other-client', clientId: 'c-2', intakeVersionId: 'iv-x', status: 'ready' },
      ],
    });
    const service = new IntakeService(fake.db);

    await service.submit('c-1', input());

    const statusById = new Map(fake.tables.recommendationRuns.map((row) => [row.id, row.status]));
    expect(statusById.get('run-ready')).toBe('superseded');
    expect(statusById.get('run-no-match')).toBe('superseded');
    expect(statusById.get('run-failed')).toBe('failed');
    expect(statusById.get('run-other-client')).toBe('ready');
  });
});

describe('IntakeService.submit — transaction serializable và rollback', () => {
  it('chạy trong transaction isolation serializable', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    await service.submit('c-1', input());

    expect(fake.transactionOptions()).toMatchObject({ isolationLevel: 'serializable' });
  });

  it('lỗi khi ghi dòng active → version mới và active đều rollback', async () => {
    const fake = fakeIntakeDb({
      clientIntakes: [
        {
          id: 'ci-1',
          clientId: 'c-1',
          versionId: 'iv-old',
          intakeText: 'Cũ',
          createdAt: '2026-11-01T00:00:00Z',
          updatedAt: '2026-11-01T00:00:00Z',
        },
      ],
    });
    fake.failOn('clientIntakes');
    const service = new IntakeService(fake.db);

    await expect(service.submit('c-1', input())).rejects.toMatchObject({
      code: 'DATABASE_ERROR',
    });

    expect(fake.tables.intakeVersions).toHaveLength(0);
    expect(fake.tables.clientIntakes).toHaveLength(1);
    expect(fake.tables.clientIntakes[0]!.versionId).toBe('iv-old');
  });

  it('lỗi khi supersede run → version và active đều rollback', async () => {
    const fake = fakeIntakeDb({
      recommendationRuns: [
        { id: 'run-ready', clientId: 'c-1', intakeVersionId: 'iv-old', status: 'ready' },
      ],
    });
    fake.failOn('recommendationRuns');
    const service = new IntakeService(fake.db);

    await expect(service.submit('c-1', input())).rejects.toMatchObject({
      code: 'DATABASE_ERROR',
    });

    expect(fake.tables.intakeVersions).toHaveLength(0);
    expect(fake.tables.clientIntakes).toHaveLength(0);
    expect(fake.tables.recommendationRuns[0]!.status).toBe('ready');
  });

  it('formulation không hợp lệ bị từ chối TRƯỚC khi mở transaction', async () => {
    const fake = fakeIntakeDb();
    const service = new IntakeService(fake.db);

    await expect(
      service.submit(
        'c-1',
        input({
          formulation: {
            ...FORMULATION,
            riskAssessment: { level: 'low', rationale: 'Mâu thuẫn', immediateDanger: true },
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    expect(fake.operations).toHaveLength(0);
    expect(fake.transactionOptions()).toBeNull();
  });
});
