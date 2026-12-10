/**
 * Intake 5P — lịch sử bất biến + ảnh chụp hiện tại.
 *
 * Hợp đồng:
 * - Mỗi lần nộp ghi MỘT dòng `intake_versions` (không sửa, không xoá) và
 *   upsert `client_intakes` trỏ tới version đó qua `versionId`.
 * - Run gợi ý cũ bị đánh dấu `superseded` trong CÙNG transaction.
 * - Formulation được validate ở ranh giới service: không hợp lệ thì không
 *   ghi gì cả.
 * - `findVersionForReview` chỉ mở khi service ở chế độ `review`.
 */
import { describe, expect, it, vi } from 'vitest';

import { IntakeService, applySafetyOverlay } from '../../src/modules/intake/application/IntakeService.js';
import type { CaseFormulation } from '../../src/modules/intake/domain/caseFormulation.js';
import {
  clientIntakes,
  intakeVersions,
  recommendationRuns,
} from '../../src/database/drizzle/schema.js';
import type { Db } from '../../src/database/db.js';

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

type Row = Record<string, unknown>;

/**
 * DB giả lập tối thiểu cho `submit()`:
 * - `transaction(fn)` chạy callback ngay với cùng connection giả.
 * - `select` đọc dòng hiện tại của `client_intakes` / `intake_versions`.
 * - `insert` / `update` ghi lại để assert.
 */
function fakeTxDb(existing: Row | null = null, versionRow: Row | null = null) {
  const state = {
    current: existing,
    version: versionRow,
    inserted: [] as Array<{ table: unknown; values: Row }>,
    updated: [] as Array<{ table: unknown; values: Row }>,
  };

  const select = vi.fn(() => ({
    top: () => ({
      from: (table: unknown) => ({
        where: () => ({
          then: (resolve: (rows: unknown[]) => unknown) => {
            const row =
              table === intakeVersions ? state.version : table === clientIntakes ? state.current : null;
            return Promise.resolve(resolve(row ? [row] : []));
          },
        }),
      }),
    }),
  }));

  const insert = vi.fn((table: unknown) => ({
    values: async (values: Row) => {
      state.inserted.push({ table, values });
      if (table === intakeVersions) state.version = values;
      if (table === clientIntakes) state.current = { id: 'ci-1', ...values };
    },
  }));

  const update = vi.fn((table: unknown) => ({
    set: (values: Row) => ({
      where: async () => {
        state.updated.push({ table, values });
        if (table === clientIntakes && state.current) state.current = { ...state.current, ...values };
      },
    }),
  }));

  const tx = { select, insert, update };
  const db = {
    ...tx,
    transaction: async (fn: (inner: typeof tx) => Promise<unknown>) => fn(tx),
  };
  return { db: db as unknown as Db, state };
}

const SUBMIT_INPUT = {
  intakeText: 'Mình mệt mỏi lâu rồi, ngủ không được.',
  safetyAnswer: 'no' as const,
  consentRecordedAt: '2026-12-10T08:00:00.000Z',
  formulation: FORMULATION,
};

describe('IntakeService.submit — ghi version + ảnh chụp hiện tại', () => {
  it('ghi một dòng intake_versions và trả versionId', async () => {
    const { db, state } = fakeTxDb();
    const service = new IntakeService(db);

    const saved = await service.submit('c-1', SUBMIT_INPUT);

    const versionInsert = state.inserted.find((i) => i.table === intakeVersions);
    expect(versionInsert).toBeDefined();
    expect(versionInsert!.values).toMatchObject({
      clientId: 'c-1',
      intakeText: SUBMIT_INPUT.intakeText,
      safetyAnswer: 'no',
      consentRecordedAt: SUBMIT_INPUT.consentRecordedAt,
      formulation: JSON.stringify(FORMULATION),
      ageGroup: null,
      completedAt: expect.any(String),
    });
    expect(saved.versionId).toBe(versionInsert!.values.id);
  });

  it('upsert client_intakes trỏ versionId vừa tạo và giữ id hiện tại ổn định', async () => {
    const { db, state } = fakeTxDb({ id: 'ci-stable', clientId: 'c-1', ageGroup: 'adult' });
    const service = new IntakeService(db);

    const saved = await service.submit('c-1', SUBMIT_INPUT);

    expect(state.updated.some((u) => u.table === clientIntakes)).toBe(true);
    expect(saved.id).toBe('ci-stable');
    expect(saved.versionId).toBe(state.version?.id);
    // ageGroup chỉ đến từ dòng đã lưu (nguồn tin cậy), không suy diễn.
    expect(saved.ageGroup).toBe('adult');
  });

  it('ageGroup của dòng mới là null — không suy từ nội dung câu chuyện', async () => {
    const { db } = fakeTxDb();
    const service = new IntakeService(db);

    const saved = await service.submit('c-1', SUBMIT_INPUT);

    expect(saved.ageGroup).toBeNull();
  });

  it('đánh dấu superseded mọi run gợi ý trước đó trong cùng transaction', async () => {
    const { db, state } = fakeTxDb();
    const service = new IntakeService(db);

    await service.submit('c-1', SUBMIT_INPUT);

    const runUpdate = state.updated.find((u) => u.table === recommendationRuns);
    expect(runUpdate).toBeDefined();
    expect(runUpdate!.values).toMatchObject({
      status: 'superseded',
      updatedAt: expect.any(String),
    });
  });

  it('formulation không hợp lệ thì ném lỗi và KHÔNG ghi gì', async () => {
    const { db, state } = fakeTxDb();
    const service = new IntakeService(db);

    await expect(
      service.submit('c-1', {
        ...SUBMIT_INPUT,
        formulation: { riskAssessment: { level: 'low' } } as unknown as CaseFormulation,
      }),
    ).rejects.toThrow();

    expect(state.inserted).toHaveLength(0);
    expect(state.updated).toHaveLength(0);
  });

  it('overlay an toàn được áp TRƯỚC khi lưu version', async () => {
    const { db, state } = fakeTxDb();
    const service = new IntakeService(db);

    await service.submit('c-1', { ...SUBMIT_INPUT, safetyAnswer: 'yes' });

    const stored = JSON.parse(String(state.version?.formulation)) as CaseFormulation;
    expect(stored.riskAssessment).toMatchObject({ level: 'high', immediateDanger: true });
  });
});

describe('IntakeService.findVersionForReview', () => {
  it('chế độ review đọc được version của client và parse formulation', async () => {
    const { db } = fakeTxDb(null, {
      id: 'iv-1',
      clientId: 'c-1',
      intakeText: 'Câu chuyện',
      safetyAnswer: 'no',
      consentRecordedAt: '2026-12-10T08:00:00.000Z',
      formulation: JSON.stringify(FORMULATION),
      ageGroup: null,
      completedAt: '2026-12-10T08:00:00.000Z',
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    });
    const service = new IntakeService(db, { mode: 'review' });

    const version = await service.findVersionForReview('c-1', 'iv-1');

    expect(version?.id).toBe('iv-1');
    expect(version?.formulation).toEqual(FORMULATION);
  });

  it('chế độ own bị chặn 403', async () => {
    const { db } = fakeTxDb();
    const service = new IntakeService(db);

    await expect(service.findVersionForReview('c-1', 'iv-1')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('không tìm thấy version thì ném 404', async () => {
    const { db } = fakeTxDb();
    const service = new IntakeService(db, { mode: 'review' });

    await expect(service.findVersionForReview('c-1', 'iv-missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('formulation đã lưu bị hỏng thì trả null thay vì object thiếu field', async () => {
    const { db } = fakeTxDb(null, {
      id: 'iv-1',
      clientId: 'c-1',
      formulation: JSON.stringify({ riskAssessment: { level: 'low' } }),
    });
    const service = new IntakeService(db, { mode: 'review' });

    const version = await service.findVersionForReview('c-1', 'iv-1');

    expect(version?.formulation).toBeNull();
  });
});

describe('applySafetyOverlay', () => {
  it('unsure không hạ cấp nguy cơ đã xác lập', () => {
    const overlaid = applySafetyOverlay(
      { ...FORMULATION, riskAssessment: { level: 'high', rationale: 'x', immediateDanger: true } },
      'unsure',
    );
    expect(overlaid.riskAssessment).toMatchObject({ level: 'high', immediateDanger: true });
  });
});
