/**
 * Intake 5P — persistence của formulation, overlay an toàn, PHQ nullable.
 *
 * Trọng tâm: SERVER là nguồn chân lý của formulation. Không có đường nào để
 * client tự gửi điểm số hay kết luận lâm sàng — mọi thứ phải đến từ
 * `formulateCase` (AI) rồi được overlay bằng câu trả lời an toàn.
 */
import { describe, expect, it, vi } from 'vitest';

import { IntakeService } from '../../src/modules/intake/application/IntakeService.js';
import type { CaseFormulation } from '../../src/modules/intake/domain/caseFormulation.js';
import { CaseFormulationSchema } from '../../src/modules/intake/domain/caseFormulation.js';
import type { Db } from '../../src/database/db.js';

/**
 * Db giả lập đủ 3 lệnh mà `submit()` dùng:
 * select (findByClientId) → update hoặc insert → select lại.
 *
 * Mô phỏng đúng ranh giới DB:
 * - cột `formulation` là `ntext` nên giá trị đi ra là **chuỗi JSON**, không
 *   phải object. `mapIntake` phải tự parse.
 * - `findByClientId` LỌC `deleted_at IS NULL`, còn `findAnyByClientId` (dùng
 *   cho `submit()`) thì KHÔNG lọc — phải ra dòng đã xoá mềm. Mock này mô
 *   phỏng đúng ranh giới đó, nếu không thì test "hồi sinh" không kiểm chứng
 *   được gì.
 */
function fakeDb(existing: Record<string, unknown> | null) {
  const state = { current: existing, updated: null as Record<string, unknown> | null };

  /** Giá trị đọc ra từ DB — `ntext` trả về chuỗi. */
  const asRow = (values: Record<string, unknown>) =>
    values.formulation && typeof values.formulation === 'object'
      ? { ...values, formulation: JSON.stringify(values.formulation) }
      : values;

  /**
   * Câu lệnh SQL do Drizzle dựng — kiểm tra xem có nhắc tới cột
   * `deleted_at` không. `isNull(clientIntakes.deletedAt)` tạo ra một `SQL` với
   * `queryChunks` chứa chính cột đó (`name: 'deleted_at'`), còn `and()` bọc
   * thêm một tầng `SQL` nên phải đệ quy.
   *
   * Nhờ vậy mock phân biệt được ĐÚNG hai lệnh đọc:
   * - `findByClientId` → có `deleted_at IS NULL` → dòng đã xoá mềm bị ẩn.
   * - `findAnyByClientId` → không nhắc `deleted_at` → dòng đã xoá mềm hiện ra.
   */
  const mentionsDeletedAt = (chunk: unknown): boolean => {
    if (!chunk || typeof chunk !== 'object') return false;
    const candidate = chunk as { name?: string; queryChunks?: unknown[] };
    if (candidate.name === 'deleted_at') return true;
    if (Array.isArray(candidate.queryChunks)) {
      return candidate.queryChunks.some(mentionsDeletedAt);
    }
    return false;
  };

  const filtersDeletedAt = (condition: unknown): boolean =>
    mentionsDeletedAt(condition);

  const select = vi.fn(() => ({
    top: () => ({
      from: () => ({
        where: (condition?: unknown) => {
          const includeDeleted = !filtersDeletedAt(condition);
          return {
            orderBy: async () => [],
            then: (resolve: (rows: unknown[]) => unknown) => {
              const current = state.current;
              const row =
                current && (includeDeleted || current.deletedAt == null)
                  ? asRow(current)
                  : null;
              return Promise.resolve(resolve(row ? [row] : []));
            },
          };
        },
      }),
    }),
  }));

  const update = vi.fn(() => ({
    set: (values: Record<string, unknown>) => {
      state.updated = values;
      state.current = { ...(state.current ?? {}), ...values };
      return { where: async () => undefined };
    },
  }));
  const insert = vi.fn(() => ({
    values: async (values: Record<string, unknown>) => {
      state.updated = values;
      state.current = { id: 'ci-new', clientId: 'c-1', ...values };
    },
  }));
  const db = { select, update, insert } as unknown as Db;
  return { db, state, select, update, insert };
}

/** Đọc formulation đã ghi xuống DB (cột `ntext` → chuỗi JSON). */
function storedFormulation(state: { updated: Record<string, unknown> | null }) {
  return JSON.parse(String(state.updated?.formulation)) as typeof FORMULATION;
}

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

describe('IntakeService.submit — formulation 5P', () => {
  it('lưu formulation do server sinh và trả về đầy đủ', async () => {
    const { db, state } = fakeDb(null);
    const service = new IntakeService(db);

    const saved = await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      broadGoal: 'ngủ ngon',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({
      formulation: JSON.stringify(FORMULATION),
      consentRecordedAt: expect.any(String),
      safetyAnswer: 'no',
    });
    expect(saved.formulation).toEqual(FORMULATION);
  });

  it('không ghi đè PHQ cũ khi bản nộp mới không có điểm số', async () => {
    const { db, state } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      phq9Score: 12,
      phq9Severity: 'moderate',
      phq9Crisis: false,
      gad7Score: null,
    });
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ phq9Score: 12, phq9Severity: 'moderate' });
  });

  it('bản nộp mới không có kết quả PHQ nào thì điểm PHQ là null, không phải 0', async () => {
    const { db, state } = fakeDb(null);
    const service = new IntakeService(db);

    const saved = await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ phq9Score: null, phq9Severity: null });
    expect(saved.phq9Score).toBeNull();
    expect(saved.phq9Severity).toBeNull();
  });

  it('giữ kết quả PHQ trước đó khi client nộp lại intake', async () => {
    const { db, state } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      phq9Score: 12,
      phq9Severity: 'moderate',
      phq9Crisis: false,
      gad7Score: 8,
    });
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ phq9Score: 12, phq9Severity: 'moderate', gad7Score: 8 });
  });
});

describe('IntakeService.submit — overlay câu trả lời an toàn', () => {
  it('safetyAnswer = yes nâng lên high + immediateDanger, bất kể AI nói gì', async () => {
    const { db, state } = fakeDb(null);
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'yes',
      ageGroup: 'adult',
      formulation: {
        ...FORMULATION,
        riskAssessment: { level: 'low', rationale: 'Không thấy dấu hiệu.', immediateDanger: false },
      },
    });

    const saved = storedFormulation(state);
    expect(saved.riskAssessment.level).toBe('high');
    expect(saved.riskAssessment.immediateDanger).toBe(true);
  });

  it('safetyAnswer = unsure để mức rủi ro unknown, không tự hạ xuống low', async () => {
    const { db, state } = fakeDb(null);
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'unsure',
      ageGroup: 'adult',
      formulation: {
        ...FORMULATION,
        riskAssessment: { level: 'low', rationale: 'Không thấy dấu hiệu.', immediateDanger: false },
      },
    });

    const saved = storedFormulation(state);
    expect(saved.riskAssessment.level).toBe('unknown');
    expect(saved.riskAssessment.immediateDanger).toBe(false);
  });

  it('safetyAnswer = no giữ nguyên mức rủi ro do AI đánh giá', async () => {
    const { db, state } = fakeDb(null);
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: {
        ...FORMULATION,
        riskAssessment: { level: 'moderate', rationale: 'Có dấu hiệu.', immediateDanger: false },
      },
    });

    const saved = storedFormulation(state);
    expect(saved.riskAssessment.level).toBe('moderate');
  });

  it('overlay không ghi đè lý do (rationale) của AI', async () => {
    const { db, state } = fakeDb(null);
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'yes',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    const saved = storedFormulation(state);
    expect(saved.riskAssessment.rationale).toBe('Không thấy dấu hiệu tự hại.');
  });

  it('safetyAnswer = unsure KHÔNG hạ cấp nguy cơ đã được AI xác lập', async () => {
    const { db, state } = fakeDb(null);
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'unsure',
      ageGroup: 'adult',
      formulation: {
        ...FORMULATION,
        riskAssessment: { level: 'high', rationale: 'Có dấu hiệu tự hại.', immediateDanger: true },
      },
    });

    const saved = storedFormulation(state);
    expect(saved.riskAssessment.level).toBe('high');
    expect(saved.riskAssessment.immediateDanger).toBe(true);
  });

  it('formulation sau overlay vẫn thoả schema của domain (immediateDanger => high)', async () => {
    const { db, state } = fakeDb(null);
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'unsure',
      ageGroup: 'adult',
      formulation: {
        ...FORMULATION,
        riskAssessment: { level: 'high', rationale: 'Có dấu hiệu tự hại.', immediateDanger: true },
      },
    });

    const saved = storedFormulation(state);
    expect(CaseFormulationSchema.safeParse(saved).success).toBe(true);
  });
});

describe('IntakeService.submit — hồi sinh dòng đã xoá mềm', () => {
  it('dòng đã soft-delete vẫn được HỒI SINH, không INSERT (tránh lỗi unique key)', async () => {
    // `UX_client_intakes_client_id` là UNIQUE không có filter ⇒ dòng đã
    // soft-delete vẫn giữ chỗ duy nhất cho client_id. INSERT thêm dòng thứ hai
    // là lỗi duplicate key của MSSQL ⇒ client không bao giờ làm lại được intake.
    const { db, state, insert, update } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      deletedAt: '2026-12-01T00:00:00Z',
      phq9Score: 12,
      phq9Severity: 'moderate',
      phq9Crisis: false,
    });
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    expect(insert).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalled();
    expect(state.updated).toMatchObject({ deletedAt: null });
  });

  it('hồi sinh dòng đã xoá mềm vẫn giữ kết quả PHQ trước đó', async () => {
    const { db, state } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      deletedAt: '2026-12-01T00:00:00Z',
      phq9Score: 12,
      phq9Severity: 'moderate',
      phq9Crisis: false,
    });
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ phq9Score: 12, phq9Severity: 'moderate' });
  });
});

describe('IntakeService.submit — không mất dữ liệu khi nộp lại', () => {
  it('giữ mục tiêu cũ khi bản nộp mới KHÔNG gửi field đó', async () => {
    const { db, state } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      broadGoal: 'ngủ ngon',
      lifestyle: 'Ngủ: kém',
      phq9Crisis: false,
    });
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ broadGoal: 'ngủ ngon', lifestyle: 'Ngủ: kém' });
  });

  it('xoá mục tiêu cũ khi client gửi rõ ràng là null', async () => {
    const { db, state } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      broadGoal: 'ngủ ngon',
      phq9Crisis: false,
    });
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      broadGoal: null,
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ broadGoal: null });
  });

  it('giữ mốc đồng ý ĐẦU TIÊN, không ghi đè mỗi lần nộp lại', async () => {
    const { db, state } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      consentRecordedAt: '2026-11-01T00:00:00Z',
      phq9Crisis: false,
    });
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      consentRecordedAt: '2026-12-05T00:00:00Z',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ consentRecordedAt: '2026-11-01T00:00:00Z' });
  });
});

describe('IntakeService — đọc formulation hỏng', () => {
  it('formulation JSON hỏng trả null thay vì object thiếu field', async () => {
    const { db } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      completedAt: '2026-12-01T00:00:00Z',
      phq9Crisis: false,
      // JSON parse được nhưng KHÔNG có shape đúng.
      formulation: { riskAssessment: { level: 'low' } },
    });
    const service = new IntakeService(db);

    const result = await service.findByClientId('c-1');
    expect(result?.formulation).toBeNull();
  });

  it('formulation vi phạm bất biến domain cũng bị loại', async () => {
    const { db } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      completedAt: '2026-12-01T00:00:00Z',
      phq9Crisis: false,
      // immediateDanger=true nhưng level='low' ⇒ vi phạm superRefine.
      formulation: {
        ...FORMULATION,
        riskAssessment: { level: 'low', rationale: 'Không rõ', immediateDanger: true },
      },
    });
    const service = new IntakeService(db);

    const result = await service.findByClientId('c-1');
    expect(result?.formulation).toBeNull();
  });
});

describe('IntakeService.findLatestForMatching — không ghi đè formulation từ PHQ', () => {
  it('trả formulation đã lưu, không dùng điểm PHQ mới hơn để suy ra lại', async () => {
    const { db } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      completedAt: '2026-12-01T00:00:00Z',
      phq9Score: 12,
      phq9Severity: 'moderate',
      phq9Crisis: false,
      gad7Score: null,
      formulation: FORMULATION,
    });
    const service = new IntakeService(db);

    const result = await service.findLatestForMatching('c-1');
    expect(result?.formulation).toEqual(FORMULATION);
    expect(result?.phq9Score).toBe(12);
  });

  it('intake chưa hoàn tất thì không trả formulation', async () => {
    const { db } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      completedAt: null,
      formulation: FORMULATION,
    });
    const service = new IntakeService(db);

    const result = await service.findLatestForMatching('c-1');
    expect(result?.completedAt).toBeNull();
  });
});
