/**
 * Therapy sessions — lịch buổi hẹn + quy tắc lặp lại.
 *
 * Ghi chú lâm sàng trong `notes` KHÔNG được ghi vào application log — chỉ lưu
 * trong DB + audit chỉ ghi người sửa.
 *
 * ## Vì sao tách service (Pha 3)
 *
 * Route cũ chứa query logic (`createQueryBuilder` với khoảng thời gian),
 * `expandRecurrence` và business rule. Tách ra để test được bằng integration
 * test thuần DB, đúng convention của `ExerciseService` / `AlertService`.
 *
 * ## 3 hành vi TypeORM phải viết tay khi chuyển sang Drizzle
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `createQueryBuilder().andWhere('s.scheduled_at >= :from')` | `and(gte(...), lte(...))` — biên **bao hàm** |
 * | `simple-json` (`byDay`, `exceptions`) | cột `ntext` → `JSON.stringify` khi ghi, `parseJsonArray()` khi đọc |
 * | `softDelete()` + `update()` là 2 lệnh riêng | giữ nguyên 2 bước trong `delete()` — xem header hàm |
 *
 * ## `delete()` = 2 lệnh, không được gộp
 *
 * Route cũ: `softDelete({ id })` **rồi** `update({ id }, { status: 'cancelled' })`.
 * Bước thứ hai trông thừa nhưng bắt buộc: có nơi query `therapy_sessions`
 * không lọc `deleted_at` (báo cáo, session-room) — nếu chỉ soft-delete thì lịch
 * đã huỷ vẫn hiện `scheduled`. Gộp lại là mất dữ liệu lịch sử.
 *
 * ## Về `status`: entity có `'in_progress'` nhưng DB không cho
 *
 * Entity TypeORM khai báo 6 giá trị (có `'in_progress'`), nhưng `SESSION_STATUSES`
 * ở route chỉ có 5 và `CK_ts_status` ở DB cũng chỉ chấp nhận 5. Ở đây giữ
 * **5 giá trị của route/DB** để hợp đồng API không đổi; ghi `'in_progress'` sẽ
 * bị DB reject. Nếu sau này cần `in_progress` thì phải sửa `CK_ts_status` trước.
 */
import { and, asc, eq, gt, gte, isNull, lte, or } from 'drizzle-orm';

import { AppError } from '../../../core/errors/AppError.js';
import { type Db } from '../../../database/db.js';
import {
  enrollments,
  curriculumSessions,
  sessionRooms,
  recurringRules,
  therapySessions,
  users,
} from '../../../database/drizzle/schema.js';

/** Trạng thái buổi hẹn — khớp `CK_ts_status` (không có `'in_progress'`). */
export type TherapySessionStatus = 'scheduled' | 'proposed' | 'completed' | 'cancelled' | 'no-show';

/** Tần suất lặp — khớp `CK_rr_freq`. */
export type RecurringFrequency = 'daily' | 'weekly' | 'monthly';

export interface TherapySessionRecord {
  id: string;
  clientId: string | null;
  clientName: string | null;
  counselorId: string | null;
  /** Id curriculum đầy đủ trong DB (không phải slug của FE). */
  courseId: string | null;
  sessionNumber: number | null;
  moduleIds: string[];
  title: string | null;
  /** Chuỗi ISO — null nếu chưa xác định. */
  scheduledAt: string | null;
  durationMin: number;
  status: TherapySessionStatus;
  type: string;
  videoUrl: string | null;
  /** Ghi chú lâm sàng — KHÔNG ghi vào log ứng dụng. */
  notes: string | null;
  recurringRuleId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RecurringRuleRecord {
  id: string;
  frequency: RecurringFrequency;
  interval: number;
  /** Đã parse từ JSON string thành `number[]` — null khi rỗng. */
  byDay: number[] | null;
  timeOfDay: string | null;
  /** Cột `date` → chuỗi `YYYY-MM-DD`. */
  startDate: string | null;
  endDate: string | null;
  count: number | null;
  /** Đã parse từ JSON string thành `string[]` — null khi rỗng. */
  exceptions: string[] | null;
  createdAt: string;
  updatedAt: string;
}

/** Payload tạo buổi hẹn. */
export interface CreateSessionInput {
  clientId?: string | null;
  clientName?: string | null;
  counselorId?: string | null;
  courseId?: string | null;
  sessionNumber?: number | null;
  moduleIds?: string[];
  title?: string | null;
  scheduledAt: string;
  durationMin?: number;
  type?: string;
  videoUrl?: string | null;
  notes?: string | null;
  recurringRuleId?: string | null;
}

/** Payload patch — mọi field tuỳ chọn, chỉ set field có thật. */
export interface UpdateSessionInput {
  expectedStatus?: TherapySessionStatus;
  completedBy?: string;
  clientId?: string;
  courseId?: string;
  sessionNumber?: number | null;
  moduleIds?: string[];
  title?: string | null;
  scheduledAt?: string;
  durationMin?: number;
  status?: TherapySessionStatus;
  type?: string;
  videoUrl?: string | null;
  notes?: string | null;
  counselorId?: string | null;
}

export interface ListSessionsFilter {
  clientId?: string;
  counselorId?: string;
  status?: TherapySessionStatus;
  /** ISO — bao hàm (`>=`). */
  from?: string;
  /** ISO — bao hàm (`<=`). */
  to?: string;
  limit: number;
  afterDate?: string;
  afterId?: string;
}

/** Số buổi tối đa sinh từ 1 quy tắc lặp (chống vô hạn khi `count` null). */
const MAX_RECURRING_INSTANCES = 60;

export class TherapySessionService {
  constructor(private readonly db: Db) {}

  async assertEnrollment(
    input: Pick<CreateSessionInput, 'clientId' | 'courseId' | 'counselorId' | 'sessionNumber'>,
  ): Promise<void> {
    if (!input.clientId || !input.courseId || !input.sessionNumber || !input.counselorId) {
      throw AppError.validation(null, 'Phải chọn khách hàng, chương trình và buổi điều trị.');
    }
    const [enrollment] = await this.db
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(
        and(
          eq(enrollments.clientId, input.clientId),
          eq(enrollments.curriculumId, input.courseId),
          eq(enrollments.counselorId, input.counselorId),
          eq(enrollments.status, 'active'),
          isNull(enrollments.deletedAt),
        ),
      );
    if (!enrollment)
      throw AppError.validation(
        null,
        'Khách hàng phải xác nhận tham gia chương trình trong chat trước khi đặt lịch.',
      );
    const [lesson] = await this.db
      .select({ id: curriculumSessions.id })
      .from(curriculumSessions)
      .where(
        and(
          eq(curriculumSessions.curriculumId, input.courseId),
          eq(curriculumSessions.number, input.sessionNumber),
          isNull(curriculumSessions.deletedAt),
        ),
      );
    if (!lesson) throw AppError.validation(null, 'Buổi điều trị không thuộc chương trình đã chọn.');
  }

  /**
   * Lịch buổi hẹn, sắp xếp `scheduledAt` **tăng dần**.
   *
   * @param filter.from / `filter.to` - bao hàm cả hai biên (`>=` / `<=`).
   */
  async list(filter: ListSessionsFilter): Promise<TherapySessionRecord[]> {
    const conditions = [isNull(therapySessions.deletedAt)];
    if (filter.clientId) conditions.push(eq(therapySessions.clientId, filter.clientId));
    if (filter.counselorId) conditions.push(eq(therapySessions.counselorId, filter.counselorId));
    if (filter.status) conditions.push(eq(therapySessions.status, filter.status));
    // TypeORM dùng `>= :from` / `<= :to` — tức bao hàm, không phải `>` / `<`.
    if (filter.from) conditions.push(gte(therapySessions.scheduledAt, filter.from));
    if (filter.to) conditions.push(lte(therapySessions.scheduledAt, filter.to));

    if (filter.afterDate && filter.afterId) {
      conditions.push(
        or(
          gt(therapySessions.scheduledAt, filter.afterDate),
          and(
            eq(therapySessions.scheduledAt, filter.afterDate),
            gt(therapySessions.id, filter.afterId),
          ),
        )!,
      );
    }
    const rows = await this.db
      .select()
      // MSSQL: `.top()` gọi **trước** `.from()`.
      .top(filter.limit)
      .from(therapySessions)
      .where(and(...conditions))
      .orderBy(asc(therapySessions.scheduledAt), asc(therapySessions.id));

    return rows.map(mapSession);
  }

  async getById(id: string): Promise<TherapySessionRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(therapySessions)
      .where(and(eq(therapySessions.id, id), isNull(therapySessions.deletedAt)));

    const row = rows[0];
    return row ? mapSession(row) : null;
  }

  /**
   * Tạo **một** buổi hẹn.
   *
   * @param input.scheduledAt - chuỗi ISO. Route parse từ `z.coerce.date()`.
   * @throws 404 nếu `clientId`/`counselorId` có giá trị nhưng không tồn tại
   *   (cột có FK — để DB raise sẽ thành 500).
   */
  async createOne(input: CreateSessionInput): Promise<TherapySessionRecord> {
    return this.db.transaction(
      async (tx) => new TherapySessionService(tx as unknown as Db).createOneInTransaction(input),
      { isolationLevel: 'serializable' },
    );
  }

  private async createOneInTransaction(input: CreateSessionInput): Promise<TherapySessionRecord> {
    await this.assertUserExists(input.clientId, 'client');
    await this.assertUserExists(input.counselorId, 'counselor');
    await this.assertEnrollment(input);

    const rows = await this.db
      .insert(therapySessions)
      .output()
      .values({
        // Buổi đơn: id không có hậu tố (khớp hành vi route cũ).
        id: buildSessionId(`ses-${Date.now()}`, 1, 1),
        clientId: input.clientId ?? null,
        clientName: input.clientName ?? null,
        counselorId: input.counselorId ?? null,
        courseId: input.courseId ?? null,
        moduleIds: JSON.stringify(input.moduleIds ?? []),
        sessionNumber: input.sessionNumber ?? null,
        title: input.title ?? null,
        scheduledAt: input.scheduledAt,
        durationMin: input.durationMin ?? 50,
        status: 'proposed',
        type: input.type ?? 'video',
        videoUrl: input.videoUrl ?? null,
        notes: input.notes ?? null,
        recurringRuleId: input.recurringRuleId ?? null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

    const row = rows[0];
    if (!row) throw new Error('[therapy-sessions] INSERT returned no row');
    return mapSession(row);
  }

  /**
   * Tạo lịch lặp: sinh N buổi từ quy tắc `RecurringRule`.
   *
   * @param recurringRuleId - id quy tắc; không tồn tại → 404.
   * @returns các buổi đã tạo, id có hậu tố `-1`, `-2`… (khớp route cũ).
   *
   * `expandRecurrence` là **thuần ký ứng dụng** (không query DB) — port nguyên
   * văn từ route cũ, chỉ đổi `rule.exceptions` từ `string[]` (TypeORM tự parse)
   * sang đã-parse sẵn ở đây. Xem `listRecurringRules()`.
   */
  async createRecurring(
    input: CreateSessionInput,
    recurringRuleId: string,
  ): Promise<TherapySessionRecord[]> {
    return this.db.transaction(
      async (tx) =>
        new TherapySessionService(tx as unknown as Db).createRecurringInTransaction(
          input,
          recurringRuleId,
        ),
      { isolationLevel: 'serializable' },
    );
  }

  private async createRecurringInTransaction(
    input: CreateSessionInput,
    recurringRuleId: string,
  ): Promise<TherapySessionRecord[]> {
    const rule = await this.getRecurringRuleById(recurringRuleId);
    if (!rule) throw AppError.notFound('recurring rule');

    await this.assertUserExists(input.clientId, 'client');
    await this.assertUserExists(input.counselorId, 'counselor');
    await this.assertEnrollment(input);

    const dates = expandRecurrence(new Date(input.scheduledAt), rule);
    const now = new Date().toISOString();
    // Timestamp chung cho **cả lô** — nếu gọi `Date.now()` trong `.map()` thì
    // 2 buổi có thể lệch 1ms khi insert chậm, làm id không cùng nhóm nữa.
    const baseId = `ses-${Date.now()}`;

    const rows = await this.db
      .insert(therapySessions)
      .output()
      .values(
        dates.map((scheduledAt, index) => ({
          id: buildSessionId(baseId, index + 1, dates.length),
          clientId: input.clientId ?? null,
          clientName: input.clientName ?? null,
          counselorId: input.counselorId ?? null,
          courseId: input.courseId ?? null,
          moduleIds: JSON.stringify(input.moduleIds ?? []),
        sessionNumber: input.sessionNumber ?? null,
          title: input.title ?? null,
          scheduledAt: scheduledAt.toISOString(),
          durationMin: input.durationMin ?? 50,
          status: 'proposed' as const,
          type: input.type ?? 'video',
          videoUrl: input.videoUrl ?? null,
          notes: input.notes ?? null,
          recurringRuleId,
          createdAt: now,
          updatedAt: now,
        })),
      );

    return rows.map(mapSession);
  }

  /**
   * Sửa buổi hẹn — chỉ `UPDATE` field có thật trong patch.
   *
   * @throws 422 nếu patch rỗng (không có gì để cập nhật).
   * @throws 404 nếu buổi hẹn không tồn tại.
   */
  async update(id: string, input: UpdateSessionInput): Promise<TherapySessionRecord> {
    return this.db.transaction(
      async (tx) => new TherapySessionService(tx as unknown as Db).updateInTransaction(id, input),
      { isolationLevel: 'serializable' },
    );
  }

  private async updateInTransaction(
    id: string,
    input: UpdateSessionInput,
  ): Promise<TherapySessionRecord> {
    const existing = await this.getById(id);
    if (!existing) throw AppError.notFound('session');
    if (input.expectedStatus && existing.status !== input.expectedStatus)
      throw AppError.validation({}, 'Lịch hẹn đã thay đổi. Vui lòng tải lại.');
    if (Object.keys(input).length === 0) {
      throw AppError.validation({}, 'Không có trường nào để cập nhật');
    }

    if (
      existing.status === 'completed' &&
      ((input.status !== undefined && input.status !== 'completed') ||
        input.clientId !== undefined ||
        input.courseId !== undefined ||
        input.sessionNumber !== undefined ||
        input.counselorId !== undefined ||
        input.scheduledAt !== undefined)
    )
      throw AppError.validation(
        {},
        'Không thể thay đổi thông tin xác nhận của phiên đã hoàn thành.',
      );
    const updates: Partial<typeof therapySessions.$inferInsert> = {
      updatedAt: new Date().toISOString(),
      ...(input.status === 'completed' && existing.status !== 'completed' && input.completedBy
        ? { completedBy: input.completedBy, completedAt: new Date().toISOString() }
        : {}),
    };
    if (
      input.clientId !== undefined ||
      input.courseId !== undefined ||
      input.sessionNumber !== undefined ||
      input.scheduledAt !== undefined ||
      input.counselorId !== undefined ||
      input.status === 'scheduled'
    ) {
      await this.assertEnrollment({ ...existing, ...input });
    }
    if (input.clientId !== undefined) updates.clientId = input.clientId;
    if (input.courseId !== undefined) updates.courseId = input.courseId;
    if (input.sessionNumber !== undefined) updates.sessionNumber = input.sessionNumber;
    if (input.moduleIds !== undefined) updates.moduleIds = JSON.stringify(input.moduleIds);
    if (input.title !== undefined) updates.title = input.title;
    if (input.scheduledAt !== undefined) updates.scheduledAt = input.scheduledAt;
    if (input.durationMin !== undefined) updates.durationMin = input.durationMin;
    if (input.status !== undefined) updates.status = input.status;
    if (input.type !== undefined) updates.type = input.type;
    if (input.videoUrl !== undefined) updates.videoUrl = input.videoUrl;
    if (input.notes !== undefined) updates.notes = input.notes;
    if (input.counselorId !== undefined) updates.counselorId = input.counselorId;

    const rows = await this.db
      .update(therapySessions)
      .set(updates)
      .where(and(eq(therapySessions.id, id), isNull(therapySessions.deletedAt)))
      .output();

    const row = rows[0];
    if (!row) throw AppError.notFound('session');
    if (input.status && ['completed', 'cancelled', 'no-show'].includes(input.status)) {
      await this.db
        .update(sessionRooms)
        .set({ closedAt: new Date().toISOString() })
        .where(eq(sessionRooms.therapySessionId, id));
    }
    return mapSession(row);
  }

  /**
   * Huỷ buổi hẹn — **2 bước**, xem giải thích ở header file.
   *
   * @throws 404 nếu buổi hẹn không tồn tại hoặc đã bị huỷ trước đó.
   */
  async delete(id: string): Promise<void> {
    const existing = await this.getById(id);
    if (!existing) throw AppError.notFound('session');

    const now = new Date().toISOString();
    await this.db
      .update(therapySessions)
      .set({ deletedAt: now, status: 'cancelled', updatedAt: now })
      .where(and(eq(therapySessions.id, id), isNull(therapySessions.deletedAt)));
  }

  /** Danh sách quy tắc lặp, `byDay`/`exceptions` đã parse thành array. */
  async listRecurringRules(): Promise<RecurringRuleRecord[]> {
    const rows = await this.db
      .select()
      .from(recurringRules)
      .where(isNull(recurringRules.deletedAt));

    return rows.map(mapRule);
  }

  // ---------------------------------------------------------------- internals

  /** Lấy 1 quy tắc, `exceptions` đã parse (dùng nội bộ bởi `createRecurring`). */
  private async getRecurringRuleById(id: string): Promise<RecurringRuleRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(recurringRules)
      .where(and(eq(recurringRules.id, id), isNull(recurringRules.deletedAt)));

    const row = rows[0];
    return row ? mapRule(row) : null;
  }

  /** `users.id` có tồn tại không — tránh lỗi FK 500. `null` = bỏ qua. */
  private async assertUserExists(id: string | null | undefined, label: string): Promise<void> {
    if (!id) return;
    const rows = await this.db
      .select({ id: users.id })
      .top(1)
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)));
    if (rows.length === 0) throw AppError.notFound(label);
  }
}

// -------------------------------------------------------------------- helpers

/** Row thô Drizzle → shape hợp đồng (tên cột đã khớp, chỉ cast status). */
function mapSession(row: typeof therapySessions.$inferSelect): TherapySessionRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    clientName: row.clientName,
    counselorId: row.counselorId,
    courseId: row.courseId,
    sessionNumber: row.sessionNumber,
    moduleIds: parseJsonArray<string>(row.moduleIds) ?? [],
    title: row.title,
    scheduledAt: row.scheduledAt,
    durationMin: row.durationMin,
    status: row.status as TherapySessionStatus,
    type: row.type,
    videoUrl: row.videoUrl,
    notes: row.notes,
    recurringRuleId: row.recurringRuleId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Row thô Drizzle → shape hợp đồng, parse 2 cột `simple-json`. */
function mapRule(row: typeof recurringRules.$inferSelect): RecurringRuleRecord {
  return {
    id: row.id,
    frequency: row.frequency as RecurringFrequency,
    interval: row.interval,
    byDay: parseJsonArray<number>(row.byDay),
    timeOfDay: row.timeOfDay,
    startDate: row.startDate,
    endDate: row.endDate,
    count: row.count,
    exceptions: parseJsonArray<string>(row.exceptions),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * `ntext` chứa JSON → array. Trả `null` nếu NULL/rỗng/JSON hỏng/không phải array.
 *
 * Nuốt lỗi parse: một row hỏng không được làm sập `GET /recurring-rules` cho
 * toàn bộ người dùng.
 */
function parseJsonArray<T>(raw: string | null): T[] | null {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

/**
 * Id buổi hẹn: `ses-<timestamp>` cho **một** buổi, `ses-<timestamp>-<n>` khi
 * sinh lặp (khớp route cũ — lô 1 buổi thì không có hậu tố).
 */
function buildSessionId(baseId: string, index: number, total: number): string {
  return total === 1 ? baseId : `${baseId}-${index}`;
}

/**
 * Sinh danh sách ngày từ quy tắc lặp — port nguyên văn logic route cũ.
 *
 * Tuần ở đây = 7 ngày, tháng = 30 ngày (như bản TypeORM) — dù không khớp lịch
 * tháng thực tế thì giữ nguyên để lịch đã tạo không đổi hành vi.
 */
function expandRecurrence(
  start: Date,
  rule: RecurringRuleRecord,
  limit = MAX_RECURRING_INSTANCES,
): Date[] {
  const dates: Date[] = [start];
  const interval = Math.max(1, rule.interval);
  const count = Math.min(rule.count ?? limit, limit);
  const exceptions = new Set(rule.exceptions ?? []);
  const stepMs =
    rule.frequency === 'daily'
      ? 24 * 60 * 60 * 1000
      : rule.frequency === 'weekly'
        ? 7 * 24 * 60 * 60 * 1000
        : 30 * 24 * 60 * 60 * 1000;

  let cursor = start;
  for (let i = 1; i < count; i += 1) {
    cursor = new Date(cursor.getTime() + stepMs * interval);
    if (rule.endDate && cursor.toISOString().slice(0, 10) > rule.endDate) break;
    const key = cursor.toISOString().slice(0, 10);
    if (exceptions.has(key)) continue;
    dates.push(cursor);
  }

  return dates;
}
