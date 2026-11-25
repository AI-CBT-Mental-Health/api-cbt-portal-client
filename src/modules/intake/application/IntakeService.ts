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
 * ## Kiểm tra quyền

 * Chỉ chính client đang đăng nhập được ghi/đọc intake của mình; supervisor đọc
 * được hội thoại (không nhận diện) khi duyệt. `MODES` bên dưới định nghĩa
 * đúng ranh giới đó.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';

import { AppError } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import { clientIntakes, phq9Assessments } from '../../../database/drizzle/schema.js';
import { phq9SeverityFromScore } from '../../phq9/domain/scoring.js';

/** Mức độ — khớp `CK_ci_phq9_sev`. */
export type IntakeSeverity = 'minimal' | 'mild' | 'moderate' | 'moderately-severe' | 'severe';

export interface ClientIntakeRecord {
  id: string;
  clientId: string;
  phq9Score: number;
  phq9Severity: IntakeSeverity;
  /** Câu 9 PHQ-9 >= 1. Wizard chặn chuyển `/crisis-support` nên thường là false. */
  phq9Crisis: boolean;
  gad7Score: number | null;
  intakeText: string | null;
  broadGoal: string | null;
  operationalGoals: string | null;
  lifestyle: string | null;
  suitability: string | null;
  ageGroup: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Input từ wizard. `phq9Score` do server TÍNH LẠI từ `answers` nếu có —
 * không tin điểm client tự gửi lên.
 */
export interface SubmitIntakeInput {
  answers?: Record<string, number> | null;
  phq9Score?: number;
  phq9Crisis?: boolean;
  gad7Score?: number | null;
  intakeText?: string | null;
  broadGoal?: string | null;
  operationalGoals?: string | null;
  lifestyle?: string | null;
  suitability?: string | null;
  ageGroup?: string | null;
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

  async findLatestForMatching(clientId: string): Promise<
    | (ClientIntakeRecord & {
        assessmentId?: string;
        assessedAt?: string;
      })
    | null
  > {
    const intake = await this.findByClientId(clientId);
    if (!intake?.completedAt) return intake;
    const [latest] = await this.db
      .select()
      .top(1)
      .from(phq9Assessments)
      .where(and(eq(phq9Assessments.clientId, clientId), isNull(phq9Assessments.deletedAt)))
      .orderBy(
        desc(phq9Assessments.assessedAt),
        desc(phq9Assessments.createdAt),
        desc(phq9Assessments.id),
      );
    if (!latest || new Date(latest.assessedAt).getTime() < new Date(intake.completedAt).getTime())
      return intake;
    return {
      ...intake,
      phq9Score: latest.score,
      phq9Severity: phq9SeverityFromScore(latest.score).severity,
      phq9Crisis: latest.crisis,
      assessmentId: latest.id,
      assessedAt: latest.assessedAt,
    };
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
   * Điểm PHQ-9 LUÔN được tính lại từ `answers` khi có. Lý do an toàn: nếu tin
   * `phq9Score` từ request thì client có thể tự khai "điểm 0" để né bước đánh
   * giá, và supervisor mất thông tin quyết định duyệt bác sĩ.
   */
  async submit(clientId: string, input: SubmitIntakeInput): Promise<ClientIntakeRecord> {
    const score = resolveScore(input);
    const crisis = resolveCrisis(input);
    const now = new Date().toISOString();

    const existing = await this.findByClientId(clientId);

    if (existing) {
      await this.db
        .update(clientIntakes)
        .set({
          phq9Score: score,
          phq9Severity: phq9SeverityFromScore(score).severity,
          phq9Crisis: crisis,
          gad7Score: input.gad7Score ?? null,
          intakeText: input.intakeText ?? null,
          broadGoal: input.broadGoal ?? null,
          operationalGoals: input.operationalGoals ?? null,
          lifestyle: input.lifestyle ?? null,
          suitability: input.suitability ?? null,
          ageGroup: input.ageGroup ?? null,
          completedAt: now,
          updatedAt: now,
        })
        .where(eq(clientIntakes.id, existing.id));

      return { ...existing, phq9Score: score, completedAt: now, updatedAt: now };
    }

    const id = `ci-${Date.now()}-${randomHex(6)}`;
    await this.db.insert(clientIntakes).values({
      id,
      clientId,
      phq9Score: score,
      phq9Severity: phq9SeverityFromScore(score).severity,
      phq9Crisis: crisis,
      gad7Score: input.gad7Score ?? null,
      intakeText: input.intakeText ?? null,
      broadGoal: input.broadGoal ?? null,
      operationalGoals: input.operationalGoals ?? null,
      lifestyle: input.lifestyle ?? null,
      suitability: input.suitability ?? null,
      ageGroup: input.ageGroup ?? null,
      completedAt: now,
      createdAt: now,
      updatedAt: now,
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
 * Chấm điểm từ `answers` nếu có, ngược lại mới dùng `phq9Score` gửi lên.
 *
 * `scorePhq9` đặt trần 27 và tự chuẩn hoá, nên không cần validate lại ở đây.
 */
function resolveScore(input: SubmitIntakeInput): number {
  if (input.answers && Object.keys(input.answers).length > 0) {
    return scorePhq9FromAnswers(input.answers);
  }
  const raw = Number(input.phq9Score ?? 0);
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(27, Math.round(raw)));
}

/**
 * Cờ khủng hoảng luôn suy ra từ `answers` khi có — không nhận trực tiếp từ
 * request, vì client có thể tắt cờ để bỏ qua bước chuyển `/crisis-support`.
 */
function resolveCrisis(input: SubmitIntakeInput): boolean {
  if (input.answers && Object.keys(input.answers).length > 0) {
    return hasCrisisFromAnswers(input.answers);
  }
  return input.phq9Crisis === true;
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

function mapIntake(row: typeof clientIntakes.$inferSelect): ClientIntakeRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    phq9Score: row.phq9Score,
    phq9Severity: row.phq9Severity as IntakeSeverity,
    phq9Crisis: Boolean(row.phq9Crisis),
    gad7Score: row.gad7Score ?? null,
    intakeText: row.intakeText ?? null,
    broadGoal: row.broadGoal ?? null,
    operationalGoals: row.operationalGoals ?? null,
    lifestyle: row.lifestyle ?? null,
    suitability: row.suitability ?? null,
    ageGroup: row.ageGroup ?? null,
    completedAt: row.completedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
