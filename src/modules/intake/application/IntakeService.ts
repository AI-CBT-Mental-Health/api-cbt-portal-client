/**
 * Intake 5P — nguồn chân lý cho formulation và lịch sử đánh giá.
 *
 * ## Mô hình dữ liệu
 *
 * - `intake_versions` là nhật ký BẤT BIẾN: mỗi lần nộp chèn một dòng mới,
 *   không bao giờ sửa dòng cũ. Mỗi version ghi consent của chính lần nộp đó.
 * - `client_intakes` là dòng ACTIVE duy nhất (unique `client_id`) trỏ tới
 *   version mới nhất. Dòng đã xoá mềm được hồi sinh thay vì chèn thêm.
 * - `recommendation_runs` cũ (`ready` / `no_match`) bị đánh `superseded`
 *   vì chúng được sinh từ formulation trước đó.
 *
 * Ba ghi trên nằm trong MỘT transaction `serializable`: nếu bất kỳ bước nào
 * lỗi, cả version mới lẫn dòng active đều rollback.
 *
 * ## Ranh giới tin cậy
 *
 * `formulation` luôn do server sinh (AI + overlay an toàn), không bao giờ
 * nhận từ client. Overlay chỉ NÂNG mức rủi ro: `yes` → `high` +
 * `immediateDanger`; `unsure` chỉ đổi `low` thành `unknown`, không hạ
 * `moderate`/`high` đã được AI xác lập.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { AppError } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import { clientIntakes, intakeVersions, recommendationRuns } from '../../../database/drizzle/schema.js';
import { CaseFormulationSchema, type CaseFormulation } from '../domain/caseFormulation.js';

export type SafetyAnswer = 'no' | 'yes' | 'unsure';

export interface ClientIntakeRecord {
  id: string;
  clientId: string;
  versionId: string;
  intakeText: string;
  ageGroup: string | null;
  safetyAnswer: SafetyAnswer | null;
  consentRecordedAt: string | null;
  formulation: CaseFormulation | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SubmitIntakeInput {
  intakeText: string;
  safetyAnswer: SafetyAnswer;
  consentRecordedAt: string;
  /**
   * Nhóm tuổi lấy từ hồ sơ client (không phải body). `null`/bỏ trống =
   * chưa biết — không suy đoán.
   */
  ageGroup?: string | null;
  formulation: CaseFormulation;
}

export interface IntakeServiceOptions {
  mode?: 'own' | 'review';
}

export class IntakeService {
  constructor(private readonly db: Db, private readonly options: IntakeServiceOptions = {}) {}

  private get canReadOthers(): boolean {
    return this.options.mode === 'review';
  }

  async findByClientId(clientId: string): Promise<ClientIntakeRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(clientIntakes)
      .where(and(eq(clientIntakes.clientId, clientId), isNull(clientIntakes.deletedAt)));
    return rows[0] ? mapIntake(rows[0]) : null;
  }

  async findLatestForMatching(clientId: string): Promise<ClientIntakeRecord | null> {
    return this.findByClientId(clientId);
  }

  /**
   * Đã hoàn tất đánh giá chưa?
   *
   * Không đủ khi `completedAt` có giá trị: dòng active có thể trỏ tới
   * version đã mất, hoặc formulation lưu hỏng/thiếu. Các luồng dùng cờ này
   * (matcher, chat giám sát) cần formulation dùng được, nên kiểm cả ba.
   */
  async hasCompleted(clientId: string): Promise<boolean> {
    const intake = await this.findByClientId(clientId);
    if (!intake || !intake.completedAt || !intake.formulation) return false;
    const versions = await this.db
      .select({ id: intakeVersions.id })
      .top(1)
      .from(intakeVersions)
      .where(eq(intakeVersions.id, intake.versionId));
    return versions.length > 0;
  }

  async submit(clientId: string, input: SubmitIntakeInput): Promise<ClientIntakeRecord> {
    const formulation = validateFormulation(input.formulation);
    const overlaid = validateFormulation(applySafetyOverlay(formulation, input.safetyAnswer));
    const storedFormulation = JSON.stringify(overlaid);
    const now = new Date().toISOString();
    const versionId = `iv-${randomUUID()}`;

    try {
      return await this.db.transaction(
        async (tx) => {
          // Đọc dòng active TRƯỚC khi chèn version: `ageGroup` chỉ được giữ
          // lại từ dữ liệu đã lưu tin cậy, không suy đoán từ câu chuyện.
          const existingRows = await tx
            .select()
            .top(1)
            .from(clientIntakes)
            .where(eq(clientIntakes.clientId, clientId));
          const existing = existingRows[0];
          const ageGroup = existing?.ageGroup ?? input.ageGroup ?? null;

          await tx.insert(intakeVersions).values({
            id: versionId,
            clientId,
            intakeText: input.intakeText,
            safetyAnswer: input.safetyAnswer,
            consentRecordedAt: input.consentRecordedAt,
            formulation: storedFormulation,
            ageGroup,
            completedAt: now,
            createdAt: now,
            updatedAt: now,
          });

          const values = {
            versionId,
            intakeText: input.intakeText,
            ageGroup,
            safetyAnswer: input.safetyAnswer,
            consentRecordedAt: input.consentRecordedAt,
            formulation: storedFormulation,
            completedAt: now,
            deletedAt: null,
            updatedAt: now,
          };

          if (existing) {
            // Hồi sinh dòng đã xoá mềm: `UX_client_intakes_client_id` là
            // UNIQUE không filter nên INSERT thêm sẽ lỗi duplicate key.
            await tx.update(clientIntakes).set(values).where(eq(clientIntakes.id, existing.id));
          } else {
            await tx.insert(clientIntakes).values({
              id: `ci-${randomUUID()}`,
              clientId,
              ...values,
              createdAt: now,
            });
          }

          await tx
            .update(recommendationRuns)
            .set({ status: 'superseded', updatedAt: now })
            .where(
              and(
                eq(recommendationRuns.clientId, clientId),
                inArray(recommendationRuns.status, ['ready', 'no_match']),
              ),
            );

          const savedRows = await tx
            .select()
            .top(1)
            .from(clientIntakes)
            .where(and(eq(clientIntakes.clientId, clientId), isNull(clientIntakes.deletedAt)));
          if (!savedRows[0]) {
            throw new AppError('DATABASE_ERROR', 'Không lưu được kết quả đánh giá');
          }
          return mapIntake(savedRows[0]);
        },
        { isolationLevel: 'serializable' },
      );
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('DATABASE_ERROR', 'Không lưu được kết quả đánh giá', { cause: error });
    }
  }

  async softDelete(clientId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .update(clientIntakes)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(clientIntakes.clientId, clientId), isNull(clientIntakes.deletedAt)));
  }

  async findForReview(clientId: string): Promise<ClientIntakeRecord> {
    if (!this.canReadOthers) {
      throw new AppError('FORBIDDEN', 'Không có quyền đọc intake của client khác');
    }
    const intake = await this.findByClientId(clientId);
    if (!intake) throw new AppError('NOT_FOUND', 'Client chưa có intake');
    return intake;
  }

  /**
   * Đọc một version lịch sử để duyệt lại.
   *
   * Lọc cả `clientId` chứ không chỉ `id`: version của client khác không được
   * đọc qua route của client này.
   */
  async findVersionForReview(clientId: string, versionId: string): Promise<ClientIntakeRecord> {
    if (!this.canReadOthers) {
      throw new AppError('FORBIDDEN', 'Không có quyền đọc intake của client khác');
    }
    const rows = await this.db
      .select()
      .top(1)
      .from(intakeVersions)
      .where(and(eq(intakeVersions.id, versionId), eq(intakeVersions.clientId, clientId)));
    const row = rows[0];
    if (!row) throw new AppError('NOT_FOUND', 'Không tìm thấy phiên bản đánh giá');
    return mapVersion(row);
  }
}

/**
 * Áp câu trả lời an toàn lên formulation do AI sinh.
 *
 * Overlay chỉ được NÂNG mức rủi ro, không bao giờ HẠ:
 * - `yes` → `high` + `immediateDanger` (client tự báo nguy cơ).
 * - `unsure` → `unknown` nếu đang `low`; `moderate`/`high` giữ nguyên vì
 *   "chưa chắc" không phải bằng chứng an toàn.
 * - `no` → giữ nguyên đánh giá của AI (AI vẫn có thể thấy nguy cơ).
 *
 * Trả object mới, không mutate đầu vào.
 */
export function applySafetyOverlay(
  formulation: CaseFormulation,
  safetyAnswer: SafetyAnswer,
): CaseFormulation {
  if (safetyAnswer === 'yes') {
    return {
      ...formulation,
      riskAssessment: { ...formulation.riskAssessment, level: 'high', immediateDanger: true },
    };
  }
  if (safetyAnswer === 'unsure' && formulation.riskAssessment.level === 'low') {
    return {
      ...formulation,
      riskAssessment: { ...formulation.riskAssessment, level: 'unknown' },
    };
  }
  return { ...formulation, riskAssessment: { ...formulation.riskAssessment } };
}

function validateFormulation(formulation: CaseFormulation): CaseFormulation {
  const parsed = CaseFormulationSchema.safeParse(formulation);
  if (!parsed.success) {
    throw AppError.validation(
      parsed.error.issues.map((issue) => ({
        field: issue.path.join('.') || '(root)',
        message: issue.message,
      })),
      'Kết quả đánh giá lâm sàng không hợp lệ',
    );
  }
  return parsed.data;
}

function parseFormulation(raw: string | null): CaseFormulation | null {
  if (!raw) return null;
  try {
    const parsed = CaseFormulationSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function mapIntake(row: typeof clientIntakes.$inferSelect): ClientIntakeRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    versionId: row.versionId ?? '',
    intakeText: row.intakeText ?? '',
    ageGroup: row.ageGroup ?? null,
    safetyAnswer: (row.safetyAnswer as SafetyAnswer | null) ?? null,
    consentRecordedAt: row.consentRecordedAt ?? null,
    formulation: parseFormulation(row.formulation ?? null),
    completedAt: row.completedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapVersion(row: typeof intakeVersions.$inferSelect): ClientIntakeRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    versionId: row.id,
    intakeText: row.intakeText,
    ageGroup: row.ageGroup ?? null,
    safetyAnswer: row.safetyAnswer as SafetyAnswer,
    consentRecordedAt: row.consentRecordedAt ?? null,
    formulation: parseFormulation(row.formulation),
    completedAt: row.completedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
