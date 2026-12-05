/**
 * Intake — ranh giới tin cậy của điểm PHQ-9.
 *
 * ## Bối cảnh
 *
 * Trước đây điểm PHQ-9 đến từ query string (`?phq9Score=17`) nên client tự
 * khai được — tự khai 0 để né đánh giá, và supervisor mất thông tin quyết
 * định duyệt bác sĩ. Luồng 5P đã bỏ hẳn bước chấm PHQ-9 trong wizard.
 *
 * ## Vì sao test này kiểm tra Ở TẦNG SERVICE
 *
 * Trước đây chỉ có Zod ở tầng route chặn `phq9Score`/`answers`. Đó là ranh giới
 * sai chỗ: một route mới gọi service mà quên truyền qua Zod sẽ mở lại lỗ
 * hổng. Nay `SubmitIntakeInput` không còn có các field này — service KHÔNG THỂ
 * nhận điểm từ client, dù gọi thế nào.
 */
import { describe, expect, it, vi } from 'vitest';

import { IntakeService } from '../../src/modules/intake/application/IntakeService.js';
import type { SubmitIntakeInput } from '../../src/modules/intake/application/IntakeService.js';
import type { Db } from '../../src/database/db.js';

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

/** Db giả lập: ghi lại giá trị được set xuống. */
function fakeDb(existing: Record<string, unknown> | null = null) {
  const state = { current: existing, updated: null as Record<string, unknown> | null };
  const select = vi.fn(() => ({
    top: () => ({
      from: () => ({
        where: () => ({
          then: (resolve: (rows: unknown[]) => unknown) =>
            Promise.resolve(resolve(state.current ? [state.current] : [])),
        }),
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
  return { db: { select, update, insert } as unknown as Db, state };
}

describe('SubmitIntakeInput — không có đường để client tự khai điểm', () => {
  it('kiểu input KHÔNG có phq9Score / answers / phq9Crisis', () => {
    const input: SubmitIntakeInput = {
      intakeText: 'Mình mệt mỏi lâu rồi.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    };
    // `in` là cách kiểm tra field vắng mặt mà vẫn hợp lệ với TypeScript —
    // truy cập `input.phq9Score` trực tiếp sẽ bằng chứng KIỂM tra (compile
    // error), không phải kiểm tra runtime.
    expect('phq9Score' in input).toBe(false);
    expect('answers' in input).toBe(false);
    expect('phq9Crisis' in input).toBe(false);
  });

  it('service không ghi điểm nào lấy từ input', async () => {
    // Gửi thêm field lạ qua cast — service phải BỎ QUA hoàn toàn vì kiểu
    // `SubmitIntakeInput` không khai báo chúng.
    const { db, state } = fakeDb();
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
      ...({ phq9Score: 27, answers: { q1: 3 }, phq9Crisis: true } as Record<string, unknown>),
    } as SubmitIntakeInput);

    expect(state.updated).toMatchObject({ phq9Score: null, phq9Severity: null });
    expect(state.updated).toMatchObject({ phq9Crisis: false });
  });
});

describe('IntakeService.submit — điểm PHQ chỉ đến từ bản ghi đã có', () => {
  it('client chưa làm PHQ-9 thì điểm là NULL, không phải 0', async () => {
    const { db, state } = fakeDb();
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ phq9Score: null, phq9Severity: null });
  });

  it('GIỮ kết quả PHQ-9 đã có từ luồng sàng lọc', async () => {
    const { db, state } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      phq9Score: 12,
      phq9Severity: 'moderate',
      phq9Crisis: false,
    });
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ phq9Score: 12, phq9Severity: 'moderate' });
  });

  it('mức độ được suy đúng thang chuẩn của module phq9', async () => {
    // 12 điểm ⇒ 'moderate' theo thang PHQ-9 chuẩn.
    const { db, state } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      phq9Score: 12,
      phq9Severity: 'moderate',
      phq9Crisis: false,
    });
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ phq9Severity: 'moderate' });
  });

  it('cờ khủng hoảng đã lưu được giữ, không bị tắt', async () => {
    const { db, state } = fakeDb({
      id: 'ci-1',
      clientId: 'c-1',
      phq9Score: 12,
      phq9Severity: 'moderate',
      phq9Crisis: true,
    });
    const service = new IntakeService(db);

    await service.submit('c-1', {
      intakeText: 'Mình mệt mỏi lâu rồi.',
      safetyAnswer: 'no',
      ageGroup: 'adult',
      formulation: FORMULATION,
    });

    expect(state.updated).toMatchObject({ phq9Crisis: true });
  });
});
