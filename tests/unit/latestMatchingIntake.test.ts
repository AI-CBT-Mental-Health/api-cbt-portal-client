/**
 * Intake dùng cho matcher — luồng 5P.
 *
 * ## Vì sao KHÔNG còn ghi đè formulation từ PHQ-9
 *
 * Trước đây `findLatestForMatching` lấy điểm PHQ-9 mới nhất rồi suy ra lại
 * mức độ. Nay `phq9Score` có thể NULL (client không làm PHQ-9 trong wizard
 * nữa) và formulation 5P là nguồn chân lý. Suy ra mức độ từ điểm số sẽ tạo
 * ra thông tin lâm sàng giả — mức "minimal" khi client thực tế cần hỗ trợ.
 *
 * ## Vì sao test này KHÔNG stub `findByClientId`
 *
 * Nếu stub hàm đọc thì test chỉ chứng minh "mock → hàm → mock" — không bắt
 * được hành vi sai. Ở đây mock DB trả DÒNG THẬT (cột `formulation` là chuỗi
 * JSON vì `ntext`), nên test thật sự đi qua `mapIntake` và `parseFormulation`.
 */
import { describe, expect, it, vi } from 'vitest';
import { IntakeService } from '../../src/modules/intake/application/IntakeService.js';
import type { Db } from '../../src/database/db.js';

/** Formulation hợp lệ — dùng để seed dòng DB. */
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

/**
 * DB giả lập trả về đúng một dòng.
 *
 * `formulation` được trả dạng CHUỖI JSON — đúng như cột `ntext` trong DB.
 * `mapIntake` phải tự parse và validate.
 */
function serviceWithRow(row: Record<string, unknown> | null) {
  const select = vi.fn(() => ({
    top: () => ({
      from: () => ({
        where: () => ({
          then: (resolve: (rows: unknown[]) => unknown) =>
            Promise.resolve(resolve(row ? [row] : [])),
        }),
      }),
    }),
  }));
  const db = { select } as unknown as Db;
  return { service: new IntakeService(db), select };
}

describe('findLatestForMatching — formulation 5P là nguồn chân lý', () => {
  it('trả formulation ĐÃ LƯU và điểm PHQ đã lưu', async () => {
    const { service } = serviceWithRow({
      id: 'ci-1',
      clientId: 'client-1',
      completedAt: '2026-11-25T00:00:00Z',
      phq9Score: 12,
      phq9Severity: 'moderate',
      phq9Crisis: false,
      intakeText: 'Lo âu',
      formulation: JSON.stringify(FORMULATION),
    });

    const result = await service.findLatestForMatching('client-1');

    expect(result?.phq9Score).toBe(12);
    expect(result?.intakeText).toBe('Lo âu');
    expect(result?.formulation?.suggestedSpecialties).toEqual(['Lo âu']);
  });

  it('formulation vẫn là giá trị ĐÃ LƯU — không bị suy lại từ điểm PHQ', async () => {
    const { service } = serviceWithRow({
      id: 'ci-1',
      clientId: 'client-1',
      completedAt: '2026-11-25T00:00:00Z',
      // Điểm 12 ⇒ mức 'moderate'. Nếu implementation suy lại mức độ từ điểm
      // thì formulation sẽ đổi theo — ở đây phải giữ nguyên giá trị đã lưu.
      phq9Score: 12,
      phq9Severity: 'moderate',
      phq9Crisis: false,
      formulation: JSON.stringify({ ...FORMULATION, severity: 'severe' as const }),
    });

    const result = await service.findLatestForMatching('client-1');

    // Mức độ trong formulation là 'severe' (đã lưu), KHÔNG phải 'moderate' suy
    // từ điểm PHQ-9.
    expect(result?.formulation?.severity).toBe('severe');
  });

  it('intake không có điểm PHQ thì điểm là null, không phải 0', async () => {
    const { service } = serviceWithRow({
      id: 'ci-1',
      clientId: 'client-1',
      completedAt: '2026-11-25T00:00:00Z',
      phq9Score: null,
      phq9Severity: null,
      phq9Crisis: false,
      formulation: JSON.stringify(FORMULATION),
    });

    const result = await service.findLatestForMatching('client-1');

    expect(result?.phq9Score).toBeNull();
    expect(result?.phq9Severity).toBeNull();
  });

  it('chưa có intake thì trả null', async () => {
    const { service } = serviceWithRow(null);

    expect(await service.findLatestForMatching('client-1')).toBeNull();
  });

  it('KHÔNG đọc bảng PHQ-9 — không có truy vấn nào cho điểm "mới hơn"', async () => {
    const { service, select } = serviceWithRow({
      id: 'ci-1',
      clientId: 'client-1',
      completedAt: '2026-11-25T00:00:00Z',
      phq9Score: 12,
      phq9Crisis: false,
      formulation: JSON.stringify(FORMULATION),
    });

    await service.findLatestForMatching('client-1');

    // Một lệnh đọc duy nhất — bảng `client_intakes`. Không có truy vấn nào
    // tới `phq9_assessments`, nên không thể ghi đè formulation từ điểm PHQ.
    expect(select).toHaveBeenCalledTimes(1);
  });
});
