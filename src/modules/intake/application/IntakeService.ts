/**
 * Client intake — lưu kết quả đánh giá ban đầu của client.
 *
 * ## Vì sao cần bảng này
 *
 * Wizard `/client/intake` trước đây chỉ ghi kết quả vào `sessionStorage`. Ba
 * hệ quả trực tiếp:
 *
 * 1. Đóng tab là mất hoàn toàn — client phải làm lại 9 câu.
 * 2. Matcher chạy server-side không đọc được, nên phải nhận điểm qua query
 *    string do FE chèn vào (`?phq9Score=17`) — client tự khai báo điểm của mình
 *    thì cả hệ thống tin theo.
 * 3. Supervisor không có gì để đọc khi duyệt bác sĩ, dù nghiệp vụ yêu cầu
 *    duyệt DỰA TRÊN bài đánh giá.
 *
 * Một client = một dòng (upsert theo `clientId`), không phải lịch sử. Lịch sử
 * điểm số theo thời gian đã nằm ở `phq9_assessments` / `gad7_assessments` —
 * bảng này chỉ giữ KẾT QUẢ ĐÁNH GIÁ ĐẦU TIÊN dùng để điều phối.
 *
 * ## `completedAt` là cờ thật
 *
 * Trước đây `IntakeGuard` suy ra "đã đánh giá" từ `profile.phq9Score` — phải
 * lặp qua cả workflow PHQ-9 để đoán. Nay `completedAt IS NOT NULL` là tín
 * hiệu duy nhất và nằm trên chính bản ghi.
 *
 * ## Luồng 5P — server là nguồn chân lý của formulation
 *
 * Wizard nay thu thập CÂU CHUYỆN tự do (`intakeText`) + câu trả lời an toàn
 * (`safetyAnswer`) + nhóm tuổi. Server gọi `formulateCase` (AI) để sinh
 * `formulation` 5P rồi lưu.
 *
 * Ba điều tuyệt đối:
 *
 * 1. **Client KHÔNG gửi formulation.** `SubmitIntakeInput.formulation` là
 *    thứ do chính service sinh ra, không phải dữ liệu đầu vào từ request.
 *    Route chặn bằng Zod `.strict()`.
 * 2. **`phq9Score` / `phq9Severity` có thể NULL.** Không làm PHQ-9 thì không
 *    có điểm. Ghi `0` là dữ liệu bịa — "minimal" giả là thông tin lâm sàng
 *    sai, và matcher sẽ xếp ca nhẹ cho một ca thực tế nặng.
 * 3. **Câu trả lời an toàn của client thắng AI.** `safetyAnswer='yes'` →
 *    `immediateDanger=true` + mức rủi ro `high`. `safetyAnswer='unsure'` →
 *    mức `unknown` (KHÔNG tự hạ xuống `low` — thiếu dữ kiện không phải là
 *    bằng chứng an toàn).
 *
 * ## Kiểm tra quyền
 *
 * Chỉ chính client đang đăng nhập được ghi/đọc intake của mình; supervisor đọc
 * được hội thoại (không nhận diện) khi duyệt. `MODES` bên dưới định nghĩa
 * đúng ranh giới đó.
 */
import { and, eq, isNull } from 'drizzle-orm';

import { AppError } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import { clientIntakes } from '../../../database/drizzle/schema.js';
import { CaseFormulationSchema, type CaseFormulation } from '../domain/caseFormulation.js';
import { phq9SeverityFromScore } from '../../phq9/domain/scoring.js';

/** Mức độ — khớp `CK_ci_phq9_sev`. */
export type IntakeSeverity = 'minimal' | 'mild' | 'moderate' | 'moderately-severe' | 'severe';

/** Câu trả lời an toàn của client. */
export type SafetyAnswer = 'no' | 'yes' | 'unsure';

export interface ClientIntakeRecord {
  id: string;
  clientId: string;
  /** NULL = chưa có kết quả PHQ-9 (luồng 5P). Không phải 0. */
  phq9Score: number | null;
  phq9Severity: IntakeSeverity | null;
  /** Câu 9 PHQ-9 >= 1. Wizard chặn chuyển `/crisis-support` nên thường là false. */
  phq9Crisis: boolean;
  gad7Score: number | null;
  intakeText: string | null;
  broadGoal: string | null;
  operationalGoals: string | null;
  lifestyle: string | null;
  suitability: string | null;
  ageGroup: string | null;
  safetyAnswer: SafetyAnswer | null;
  consentRecordedAt: string | null;
  /** Formulation 5P do server sinh — null nếu chưa có. */
  formulation: CaseFormulation | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Input từ wizard.
 *
 * KHÔNG có `formulation` từ client — formulation là thứ service sinh. Field
 * `formulation` trong `SubmitIntakeInput` là kết quả đã được server kiểm
 * soát, truyền vào service để ghi xuống DB.
 *
 * ## Vì sao KHÔNG có `answers` / `phq9Score` / `phq9Crisis`
 *
 * Luồng 5P không chấm PHQ-9 trong wizard nữa. Ba field này từng là đường để
 * CLIENT tự khai điểm số. Giữ chúng ở đây nghĩa là service vẫn tin client —
 * chỉ có tầng Zod chặn. Ranh giới tin cậy phải nằm ở TẦNG SERVICE, không
 * phải ở tầng route: một route mới gọi service mà quên truyền qua Zod sẽ mở
 * lại lỗ hổng.
 *
 * Kết quả PHQ-9 vẫn được GIỮ lại khi client đã có từ luồng sàng lọc (đọc
 * từ bản ghi hiện có), nhưng không bao giờ do client gửi lên.
 */
export interface SubmitIntakeInput {
  gad7Score?: number | null;
  intakeText?: string | null;
  broadGoal?: string | null;
  operationalGoals?: string | null;
  lifestyle?: string | null;
  suitability?: string | null;
  ageGroup?: string | null;
  safetyAnswer?: SafetyAnswer | null;
  consentRecordedAt?: string | null;
  /** Formulation do server sinh — không bao giờ nhận từ request. */
  formulation?: CaseFormulation | null;
}

export interface IntakeServiceOptions {
  /** Bật lên để supervisor/admin đọc intake của client khác (màn hình duyệt). */
  mode?: 'own' | 'review';
}

export class IntakeService {
  constructor(
    private readonly db: Db,
    private readonly options: IntakeServiceOptions = {},
  ) {}

  private get canReadOthers(): boolean {
    return this.options.mode === 'review';
  }

  /** Đọc intake của một client. `null` nếu chưa đánh giá. */
  async findByClientId(clientId: string): Promise<ClientIntakeRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(clientIntakes)
      .where(and(eq(clientIntakes.clientId, clientId), isNull(clientIntakes.deletedAt)));

    const row = rows[0];
    return row ? mapIntake(row) : null;
  }

  /**
   * Đọc DÙ KỂ CẢ dòng đã xoá mềm.
   *
   * Lý do tồn tại: `UX_client_intakes_client_id` là UNIQUE **không có filter**
   * (đã kiểm trên DB) — dòng đã soft-delete vẫn giữ chỗ duy nhất cho
   * `client_id`. Nếu `submit()` chỉ nhìn dòng chưa xoá thì sẽ đi vào nhánh
   * INSERT và đụng lỗi duplicate key.
   *
   * Chỉ dùng ở `submit()` — nơi cần biết "chỗ duy nhất của client này đang
   * ở đâu" để hồi sinh (revive) thay vì tạo dòng mới.
   */
  private async findAnyByClientId(clientId: string): Promise<ClientIntakeRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(clientIntakes)
      .where(eq(clientIntakes.clientId, clientId));

    const row = rows[0];
    return row ? mapIntake(row) : null;
  }

  /**
   * Intake dùng cho matcher.
   *
   * KHÔNG còn ghi đè `phq9Score` bằng kết quả PHQ-9 mới nhất: trong luồng 5P
   * `phq9Score` có thể NULL và formulation mới là nguồn chân lý. Suy ra lại
   * mức độ từ điểm số sẽ tạo ra thông tin lâm sàng giả — và còn đụng lỗi
   * unique key nếu client từng soft-delete rồi làm lại intake.
   *
   * Chỉ đọc MỘT bảng (`client_intakes`). Matcher cần `formulation` và
   * `completedAt` — hai trường này là đủ để chấm điểm ứng viên.
   */
  async findLatestForMatching(clientId: string): Promise<ClientIntakeRecord | null> {
    return this.findByClientId(clientId);
  }

  /**
   * Client đã hoàn tất đánh giá chưa.
   *
   * Dùng cho `IntakeGuard` và cho quyền mở chat giám sát. Trả boolean thay vì
   * throw để caller tự quyết định phản hồi.
   */
  async hasCompleted(clientId: string): Promise<boolean> {
    const intake = await this.findByClientId(clientId);
    return intake !== null && intake.completedAt !== null;
  }

  /**
   * Lưu (hoặc cập nhật) kết quả đánh giá của client.
   *
   * Idempotent theo `clientId` — client làm lại wizard sẽ ghi đè chứ không tạo
   * dòng thứ hai (`UX_client_intakes_client_id` chống race).
   *
   * Điểm PHQ-9 được giữ nguyên nếu bản nộp mới không có: client đã làm
   * PHQ-9 ở luồng sàng lọc thì kết quả đó vẫn đúng ở `client_intakes`.
   * Ngược lại (dòng mới) `phq9Score` = NULL — không bịa điểm 0.
   */
  async submit(clientId: string, input: SubmitIntakeInput): Promise<ClientIntakeRecord> {
    const now = new Date().toISOString();
    /**
     * Tìm dòng ĐANG TỒN TẠI kể cả khi đã xoá mềm.
     *
     * `UX_client_intakes_client_id` là UNIQUE không có filter ⇒ dòng đã
     * soft-delete vẫn giữ chỗ cho `client_id`. Nếu chỉ nhìn dòng chưa xoá thì
     * client làm lại intake sẽ đi vào nhánh INSERT và đụng lỗi duplicate key
     * — họ không bao giờ làm lại được nữa.
     */
    const existing = await this.findAnyByClientId(clientId);

    /**
     * Formulation được overlay bằng câu trả lời an toàn của client TRƯỚC khi
     * ghi. Đây là ranh giới tin cậy: client tự trả lời "có nguy cơ" là dữ liệu
     * có thật; AI suy luận từ câu chuyện là ước lượng.
     */
    const formulation = input.formulation
      ? applySafetyOverlay(input.formulation, input.safetyAnswer ?? null)
      : null;

    const score = resolveScore(existing);
    const severity = score === null ? null : severityFromScore(score);
    const crisis = resolveCrisis(existing);

    const values = {
      phq9Score: score,
      phq9Severity: severity,
      phq9Crisis: crisis,
      gad7Score: keepOrPrevious(input.gad7Score, existing?.gad7Score ?? null),
      intakeText: input.intakeText ?? null,
      // Giữ giá trị cũ khi bản nộp mới KHÔNG cung cấp field (undefined) —
      // client làm lại wizard không mất mục tiêu đã khai.
      broadGoal: keepOrPrevious(input.broadGoal, existing?.broadGoal ?? null),
      operationalGoals: keepOrPrevious(input.operationalGoals, existing?.operationalGoals ?? null),
      lifestyle: keepOrPrevious(input.lifestyle, existing?.lifestyle ?? null),
      suitability: keepOrPrevious(input.suitability, existing?.suitability ?? null),
      ageGroup: input.ageGroup ?? null,
      safetyAnswer: input.safetyAnswer ?? null,
      // Đồng ý là SỰ KIỆN một lần: giữ mốc đầu tiên, không ghi đè mỗi lần nộp.
      consentRecordedAt: existing?.consentRecordedAt ?? input.consentRecordedAt ?? now,
      formulation: formulation ? JSON.stringify(formulation) : null,
      completedAt: now,
      updatedAt: now,
    };

    if (existing) {
      // `deletedAt: null` — hồi sinh dòng đã xoá mềm thay vì tạo dòng mới.
      await this.db
        .update(clientIntakes)
        .set({ ...values, deletedAt: null })
        .where(eq(clientIntakes.id, existing.id));

      const saved = await this.findByClientId(clientId);
      if (!saved) {
        throw new AppError('DATABASE_ERROR', 'Không lưu được kết quả đánh giá');
      }
      return saved;
    }

    const id = `ci-${Date.now()}-${randomHex(6)}`;
    await this.db.insert(clientIntakes).values({
      id,
      clientId,
      ...values,
      createdAt: now,
    });

    const saved = await this.findByClientId(clientId);
    if (!saved) {
      throw new AppError('DATABASE_ERROR', 'Không lưu được kết quả đánh giá');
    }
    return saved;
  }

  /**
   * Xoá mềm intake. Dành cho luồng khủng hoảng: client đánh giá xong rồi
   * không tiếp tục được chăm sóc, cần bỏ "đã đánh giá" để đánh giá lại.
   */
  async softDelete(clientId: string): Promise<void> {
    await this.db
      .update(clientIntakes)
      .set({ deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
      .where(and(eq(clientIntakes.clientId, clientId), isNull(clientIntakes.deletedAt)));
  }

  /**
   * Đọc intake cho supervisor dùng khi duyệt yêu cầu.
   *
   * Ném 403 nếu service không được mở chế độ `review` — gọi nhầm từ route của
   * client sẽ bị chặn ngay thay vì lộ dữ liệu.
   */
  async findForReview(clientId: string): Promise<ClientIntakeRecord> {
    if (!this.canReadOthers) {
      throw new AppError('FORBIDDEN', 'Không có quyền đọc đánh giá của client khác');
    }
    const intake = await this.findByClientId(clientId);
    if (!intake) {
      throw new AppError('NOT_FOUND', 'Client chưa làm đánh giá ban đầu');
    }
    return intake;
  }
}

/**
 * Overlay câu trả lời an toàn của client lên formulation của AI.
 *
 * - `yes` → `immediateDanger = true` + mức rủi ro `high`. Lý do AI có thể
 *   đọc "tôi không có ý định tự hại" trong câu chuyện, nhưng client vừa báo
 *   đang có nguy cơ → phải ưu tiên tín hiệu trực tiếp.
 * - `unsure` → mức `unknown` (KHÔNG tự hạ xuống `low`: thiếu dữ kiện không phải
 *   bằng chứng an toàn). Ngoại lệ: nếu AI đã xác lập `immediateDanger = true`
 *   thì nguy cơ ĐÃ được xác nhận — `unsure` không được xoá nguy cơ đó. Khi đó
 *   giữ `high` để không vi phạm bất biến của domain
 *   (`immediateDanger === true` ⇒ `level === 'high'`).
 * - `no` → giữ nguyên đánh giá của AI.
 *
 * `rationale` của AI KHÔNG bị ghi đè — lý do là của mô hình, không phải của
 * người dùng.
 */
export function applySafetyOverlay(
  formulation: CaseFormulation,
  safetyAnswer: SafetyAnswer | null,
): CaseFormulation {
  if (safetyAnswer === 'yes') {
    return {
      ...formulation,
      riskAssessment: {
        ...formulation.riskAssessment,
        level: 'high',
        immediateDanger: true,
      },
    };
  }
  if (safetyAnswer === 'unsure') {
    // Nguy cơ đã được AI xác lập thì không được hạ cấp.
    if (formulation.riskAssessment.immediateDanger) {
      return formulation;
    }
    return {
      ...formulation,
      riskAssessment: {
        ...formulation.riskAssessment,
        level: 'unknown',
      },
    };
  }
  return formulation;
}

/**
 * Điểm PHQ-9 của bản ghi.
 *
 * Trả `null` khi không có — KHÔNG trả 0. Điểm 0 nghĩa là "đã chấm và không
 * có triệu chứng", khác hẳn "chưa chấm".
 *
 * Luồng 5P KHÔNG nhận điểm từ client: chỉ giữ kết quả PHQ-9 đã có sẵn từ
 * luồng sàng lọc, hoặc `null` nếu client chưa làm PHQ-9.
 */
function resolveScore(existing: ClientIntakeRecord | null): number | null {
  return existing?.phq9Score ?? null;
}

/**
 * Cờ khủng hoảng.
 *
 * Luồng 5P không nhận cờ từ client — client có thể tắt cờ để bỏ qua bước
 * chuyển `/crisis-support`. Chỉ giữ cờ đã lưu từ luồng sàng lọc.
 */
function resolveCrisis(existing: ClientIntakeRecord | null): boolean {
  return existing?.phq9Crisis ?? false;
}

/**
 * Mức độ từ điểm PHQ-9.
 *
 * Dùng thang CHUẨN của module `phq9` (`phq9SeverityFromScore`) thay vì viết
 * lại bảng ngưỡng ở đây — hai bảng lệch nhau là hai nguồn sự thật, và mức độ
 * ghi vào DB phải khớp đúng thang mà matcher và báo cáo đọc.
 */
function severityFromScore(score: number): IntakeSeverity {
  return phq9SeverityFromScore(score).severity;
}

/**
 * Giữ giá trị cũ khi bản nộp mới KHÔNG cung cấp field.
 *
 * Phân biệt `undefined` (không gửi) với `null` (gửi rõ ràng là xoá):
 * - `undefined` → giữ giá trị cũ.
 * - `null` → xoá (client cố ý bỏ mục tiêu cũ).
 *
 * Đây là nguyên tắc "không mất dữ liệu khi client làm lại wizard".
 */
function keepOrPrevious<T>(next: T | null | undefined, previous: T | null): T | null {
  return next === undefined ? previous : next;
}

/**
 * Chấm điểm PHQ-9 từ map `q1..q9`. Pure — export để unit test không cần DB.
 *
 * Clamp từng câu về 0-3 và bỏ qua giá trị không phải số, vì đây là ranh giới
 * tin cậy: cùng một bộ `answers` phải cho cùng một điểm dù client gửi `"2"`
 * (string) hay `2` (number), hay gửi thừa câu rác.
 */
export function scorePhq9FromAnswers(answers: Record<string, number>): number {
  let total = 0;
  for (let i = 1; i <= 9; i += 1) {
    const value = Number(answers[`q${i}`] ?? 0);
    total += Number.isFinite(value) ? Math.max(0, Math.min(3, Math.round(value))) : 0;
  }
  return total;
}

/** Cờ khủng hoảng từ câu 9 của bộ `answers`. */
export function hasCrisisFromAnswers(answers: Record<string, number>): boolean {
  return Number(answers.q9 ?? 0) >= 1;
}

function randomHex(len: number): string {
  const chars = 'abcdef0123456789';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

/**
 * Parse JSON formulation từ cột `ntext`.
 *
 * Cột có thể chứa JSON không hợp lệ nếu có bản ghi cũ ghi tay — trả `null`
 * thay vì ném lỗi để một dòng hỏng không làm sập cả màn hình intake.
 *
 * JSON **parse được** không đồng nghĩa với hợp lệ: `{"riskAssessment":{}}`
 * parse ra object nhưng không có shape đúng. Nếu chỉ `JSON.parse` rồi cast,
 * mọi consumer tin vào kiểu `CaseFormulation` sẽ đọc `undefined` ở
 * `riskAssessment.level` và render ra nội dung lâm sàng hỏng. Vì vậy parse
 * là RANH GIỚI: validate bằng schema của domain trước khi trả về.
 *
 * Validate cũng giữ bất biến `immediateDanger === true ⇒ level === 'high'` ở
 * đường đọc — thứ mà cast thô âm thầm bỏ qua.
 */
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
    phq9Score: row.phq9Score ?? null,
    phq9Severity: (row.phq9Severity as IntakeSeverity | null) ?? null,
    phq9Crisis: Boolean(row.phq9Crisis),
    gad7Score: row.gad7Score ?? null,
    intakeText: row.intakeText ?? null,
    broadGoal: row.broadGoal ?? null,
    operationalGoals: row.operationalGoals ?? null,
    lifestyle: row.lifestyle ?? null,
    suitability: row.suitability ?? null,
    ageGroup: row.ageGroup ?? null,
    safetyAnswer: (row.safetyAnswer as SafetyAnswer | null) ?? null,
    consentRecordedAt: row.consentRecordedAt ?? null,
    formulation: parseFormulation(row.formulation ?? null),
    completedAt: row.completedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
