/**
 * Exercises — nghiệp vụ CRUD bài tập (homework) gán cho bệnh nhân.
 *
 * ## Vì sao tách service riêng (Pha 3)
 *
 * Trước đây `exercises.routes.ts` chứa **toàn bộ** query logic lẫn HTTP
 * logic trong một file 210 dòng — không test được business rule mà không
 * dựng Express + DB. Tách `ExerciseService` ra để:
 * - Business rule test được bằng integration test thuần DB.
 * - Route chỉ còn validate → gọi service → trả DTO.
 * - Giữ đúng convention của `HandoutCatalogService` (Pha 2).
 *
 * ## 4 hành vi TypeORM phải viết tay khi chuyển sang Drizzle
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `find({ where, take })` dựng động | `and(...)` chỉ gắn điều kiện có thật + `.top(limit)` |
 * | `simple-json` cho `answer` | cột là `ntext` → `JSON.stringify` khi ghi, `parseAnswer()` khi đọc |
 * | `save()` partial | `submit()`/`grade()` chỉ `UPDATE` đúng cột liên quan |
 * | `@DeleteDateColumn` | `isNull(exercises.deletedAt)` tường minh ở mọi query đọc |
 *
 * ## Hợp đồng API với FE — `answer` và timestamp
 *
 * `answer` là `ntext` chứa JSON string, nhưng **luôn trả về object** cho
 * client (parse ở biên service) để không đổi hợp đồng so với bản TypeORM.
 * Timestamp là **chuỗi ISO** (cột `datetime2({ mode: 'string' })`) — khi
 * `res.json()` serialize ra cũng là ISO nên client không nhận thấy khác biệt.
 */
import { and, count, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import {
  parseMaterials,
  serializeMaterials,
  type SessionMaterial,
} from '../../treatment/domain/sessionContent.js';
import { AppError } from '../../../core/errors/AppError.js';
import { formatDisplayIdentity } from '../../identity/domain/displayIdentity.js';
import { type Db } from '../../../database/db.js';
import {
    clientProfiles,
  curriculumSessions,
  exercises,
  users,
} from '../../../database/drizzle/schema.js';
import {
  parseWorksheetSnapshot,
  type WorksheetSnapshot,
} from '../domain/worksheetAssignment.js';

/** Trạng thái vòng đời bài tập — khớp `CK_ex_status` ở DB. */
export type ExerciseStatus =
  | 'assigned'
  | 'in_progress'
  | 'submitted'
  | 'graded'
  /** Tham vấn viên đã yêu cầu thân chủ nộp lại (lạc đề/thiếu nội dung…). */
  | 'revision_requested';

/** Bài tập + `sessionNumber` đã enrich (null khi không có/đã xoá session). */
export interface ExerciseRecord {
  id: string;
  clientId: string;
  counselorId: string | null;
  title: string;
  description: string | null;
  materials: SessionMaterial[];
  /** Cột `date` → chuỗi `YYYY-MM-DD` (hoặc null). */
  dueDate: string | null;
  allowLateSubmission: boolean;
  sessionId: string | null;
  status: ExerciseStatus;
  /** Chuỗi ISO — null khi chưa nộp. */
  submittedAt: string | null;
  /** **Đã parse từ JSON string**, hoặc null. Xem giải thích ở header. */
  answer: Record<string, unknown> | null;
  /**
   * Ảnh chụp worksheet có cấu trúc lúc giao bài — đã parse, hoặc `null`.
   *
   * Đây là **provenance**: bài nộp validate theo snapshot này, không khớp theo
   * `title`. Xem `domain/worksheetAssignment.ts`.
   */
  worksheetSnapshot: WorksheetSnapshot | null;
  gradeScore: number | null;
  gradeFeedback: string | null;
  /** Cột DB tên `graded_by`, entity TypeORM cũ gọi là `gradedById`. */
  gradedById: string | null;
  /** Số buổi trong curriculum — để FE hiện "Buổi X" mà không tự resolve. */
  sessionNumber: number | null;
  /** Tên hiển thị của bệnh nhân: `Biệt danh (@mã định danh)`. */
  clientName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Payload tạo bài tập mới. */
export interface CreateExerciseInput {
  clientId: string;
  counselorId: string | null;
  title: string;
  description?: string | null;
  materials?: SessionMaterial[];
  dueDate?: string | null;
  allowLateSubmission?: boolean;
  sessionId?: string | null;
  /**
   * Ảnh chụp worksheet lúc giao. `null` → bài tập nộp tệp thuần (như cũ).
   *
   * Service **không** tự dựng snapshot từ catalog: tham vấn viên chọn
   * worksheet trong UI, FE gửi kèm snapshot đã chọn. Nhờ vậy bài giao luôn
   * gắn với đúng phiên bản catalog mà tham vấn viên nhìn thấy.
   */
  worksheetSnapshot?: WorksheetSnapshot | null;
}

/** Bộ lọc list — mọi field tuỳ chọn. */
export interface ListExercisesFilter {
  clientId?: string;
  status?: ExerciseStatus | ExerciseStatus[];
  /**
   * Chỉ lấy bài của bệnh nhân đang được gán cho counselor này
   * (`client_profiles.assigned_counselor_id`). Dùng cho role `therapist` để
   * không thấy bài của bệnh nhân chưa được giám sát viên duyệt.
   */
  counselorScopeId?: string;
  limit: number;
  page?: number;
  search?: string;
  sessionNumber?: number;
  ids?: string[];
}

export class ExerciseService {
  constructor(private readonly db: Db) {}

  /**
   * Danh sách bài tập, mới nhất trước.
   *
   * @param filter - `clientId`/`status` bỏ trống thì không lọc (counselor xem
   *   được tất cả). Client **luôn** phải truyền `clientId = chính mình` —
   *   route chịu trách nhiệm ép, xem `listForCaller`.
   */
  async list(filter: ListExercisesFilter): Promise<ExerciseRecord[]> {
    const conditions = await this.buildConditions(filter);
    // Không có điều kiện nào khả thi (vd counselor chưa có bệnh nhân) → rỗng,
    // không chạy query thừa.
    if (!conditions) return [];

    const rows = await this.db
      .select()
      .from(exercises)
      .where(and(...conditions))
      .orderBy(desc(exercises.createdAt), desc(exercises.id))
      .offset(((filter.page ?? 1) - 1) * filter.limit)
      .fetch(filter.limit);

    return this.attachSessionNumbers(rows);
  }

  /**
   * Tổng số bài khớp bộ lọc — cho phân trang phía FE.
   *
   * Dùng **cùng** `buildConditions` với `list` để trang và tổng luôn khớp
   * nhau; nếu đếm bằng câu điều kiện riêng thì chỉ cần sửa một bên là FE thấy
   * số trang sai.
   */
  async count(filter: ListExercisesFilter): Promise<number> {
    const conditions = await this.buildConditions(filter);
    if (!conditions) return 0;

    const [row] = await this.db
      .select({ total: count() })
      .from(exercises)
      .where(and(...conditions));
    // MSSQL: `count()` trả string → ép Number trước khi trả JSON.
    return Number(row?.total ?? 0);
  }

  /**
   * Số bài theo từng trạng thái — bỏ qua bộ lọc `status` để đếm trên **toàn
   * bộ** danh sách của bệnh nhân (dòng "x/y bài đã hoàn thành" phải khớp tổng,
   * không phải khớp trang đang xem).
   */
  async counts(filter: ListExercisesFilter): Promise<Record<string, number>> {
    const conditions = await this.buildConditions({ ...filter, status: undefined });
    if (!conditions) return {};

    const rows = await this.db
      .select({ status: exercises.status, total: count() })
      .from(exercises)
      .where(and(...conditions))
      .groupBy(exercises.status);

    const counts: Record<string, number> = {};
    for (const row of rows) counts[row.status] = Number(row.total);
    return counts;
  }

  /**
   * Điều kiện WHERE dùng chung cho `list` và `count`.
   *
   * `null` nghĩa là bộ lọc chắc chắn không khớp bài nào (counselor không phụ
   * trách bệnh nhân nào) — caller trả rỗng thay vì dựng `inArray` rỗng (SQL sai).
   */
  private async buildConditions(filter: ListExercisesFilter): Promise<SQL[] | null> {
    const conditions = [
      // Soft delete: TypeORM tự thêm, Drizzle phải viết tường minh.
      isNull(exercises.deletedAt),
    ];
    if (filter.ids) {
      if (filter.ids.length === 0) return null;
      conditions.push(inArray(exercises.id, filter.ids));
    }
    if (filter.search?.trim()) {
      const pattern = `%${filter.search.trim()}%`;
      conditions.push(
        sql`(${exercises.title} LIKE ${pattern} OR EXISTS (SELECT 1 FROM ${users} WHERE ${users.id} = ${exercises.clientId} AND (${users.nickname} LIKE ${pattern} OR ${users.uniqueCode} LIKE ${pattern})))`,
      );
    }
    if (filter.sessionNumber !== undefined) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM ${curriculumSessions} WHERE ${curriculumSessions.id} = ${exercises.sessionId} AND ${curriculumSessions.number} = ${filter.sessionNumber})`,
      );
    }
    if (filter.clientId) conditions.push(eq(exercises.clientId, filter.clientId));
    if (filter.status) {
      conditions.push(
        Array.isArray(filter.status)
          ? inArray(exercises.status, filter.status)
          : eq(exercises.status, filter.status),
      );
    }
    if (filter.counselorScopeId) {
      const scopedIds = await this.listAssignedClientIds(filter.counselorScopeId);
      // `inArray` rỗng sinh SQL sai → không có bệnh nhân nào thì không có bài nào.
      if (scopedIds.length === 0) return null;
      conditions.push(inArray(exercises.clientId, scopedIds));
    }
    return conditions;
  }

  /**
   * Lấy 1 bài tập kèm `sessionNumber`.
   *
   * @param id - id bài tập
   * @param clientId - nếu truyền, row thuộc client khác sẽ trả `null`
   *   (dùng cho enforce ownership mà không ném lỗi)
   */
  async getById(id: string, clientId?: string): Promise<ExerciseRecord | null> {
    const conditions = [eq(exercises.id, id), isNull(exercises.deletedAt)];
    if (clientId) conditions.push(eq(exercises.clientId, clientId));

    const rows = await this.db
      .select()
      .top(1)
      .from(exercises)
      .where(and(...conditions));

    const row = rows[0];
    if (!row) return null;

    const [withSession] = await this.attachSessionNumbers([row]);
    return withSession ?? null;
  }

  /**
   * Counselor gán bài tập mới.
   *
   * Kiểm tra client tồn tại trước khi insert — `client_id` có foreign key
   * tới `users`, nên để DB raise lỗi FK sẽ trả 500 thay vì 404 có chủ đích.
   */
  async create(input: CreateExerciseInput): Promise<ExerciseRecord> {
    // `client_id` có FK tới `users` — kiểm tra trước để trả 404 có chủ đích
    // thay vì để DB raise lỗi FK (thành 500).
    if (!(await this.userExists(input.clientId))) {
      throw AppError.notFound('client');
    }

    const now = new Date().toISOString();
    const rows = await this.db
      .insert(exercises)
      // MSSQL không có `RETURNING` → `.output()` = `OUTPUT INSERTED.*`.
      .output()
      .values({
        id: `ex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId: input.clientId,
        counselorId: input.counselorId,
        title: input.title,
        description: input.description ?? null,
        materials: serializeMaterials(input.materials),
        dueDate: input.dueDate ?? null,
        allowLateSubmission: input.allowLateSubmission ?? true,
        sessionId: input.sessionId ?? null,
        worksheetSnapshot: input.worksheetSnapshot
          ? JSON.stringify(input.worksheetSnapshot)
          : null,
        status: 'assigned',
        submittedAt: null,
        answer: null,
        gradeScore: null,
        gradeFeedback: null,
        gradedBy: null,
        createdAt: now,
        updatedAt: now,
      });

    const row = rows[0];
    if (!row) throw new Error('[exercises] INSERT returned no row');

    const [record] = await this.attachSessionNumbers([row]);
    if (!record) throw new Error('[exercises] Could not map the freshly inserted row');
    return record;
  }

  /**
   * Bệnh nhân nộp bài.
   *
   * @param clientId - dùng để chặn nộp bài của người khác (403).
   * @throws 403 nếu bài không thuộc `clientId`.
   */
  async submit(
    id: string,
    clientId: string,
    answer: Record<string, unknown>,
  ): Promise<ExerciseRecord> {
    const existing = await this.getById(id);
    if (!existing) throw AppError.notFound('exercise');
    if (existing.clientId !== clientId) {
      throw AppError.forbidden('Bạn chỉ được nộp bài của chính mình');
    }

    return this.markSubmitted(id, answer);
  }

  /**
   * Counselor/supervisor nộp bài (quyền cũ cho phép mọi role qua `ALL_ROLES`).
   *
   * Không kiểm tra ownership theo `clientId` — bài thuộc bệnh nhân nào thì
   * người chăm sóc vẫn được nộp hộ. Vẫn phải chặn bài đã bị xoá.
   */
  async submitAsStaff(id: string, answer: Record<string, unknown>): Promise<ExerciseRecord> {
    const existing = await this.getById(id);
    if (!existing) throw AppError.notFound('exercise');
    return this.markSubmitted(id, answer);
  }

  /** Phần `submit`/`submitAsStaff` dùng chung — chỉ UPDATE các cột nộp bài. */
  private async markSubmitted(
    id: string,
    answer: Record<string, unknown>,
  ): Promise<ExerciseRecord> {
    const existing = await this.getById(id);
    if (!existing) throw AppError.notFound('exercise');
    /**
     * Bài đang ở trạng thái `revision_requested` là **tham vấn viên tự yêu cầu**
     * thân chủ nộp lại — không được chặn bằng hạn nộp gốc, nếu không thân chủ
     * rơi vào ngõ cụt: thầy yêu cầu sửa nhưng hệ thống khoá nộp bài.
     */
    const awaitingRevision = existing.status === 'revision_requested';
    if (
      !awaitingRevision &&
      existing.allowLateSubmission === false &&
      existing.dueDate &&
      Date.now() > new Date(`${existing.dueDate}T23:59:59.999+07:00`).getTime()
    ) {
      throw AppError.forbidden('Đã hết hạn nộp bài. Bài tập này không cho phép nộp trễ.');
    }
    const now = new Date().toISOString();
    return this.updateReturning(id, {
      // `simple-json` của TypeORM tự serialize — Drizzle thì tự làm.
      answer: JSON.stringify(answer),
      status: 'submitted',
      submittedAt: now,
      updatedAt: now,
    });
  }

  /**
   * Counselor chấm điểm.
   *
   * Chỉ set cột liên quan tới việc chấm — `answer` đã nộp được giữ nguyên
   * (bản TypeORM cũ cũng vậy vì `repo.update` chỉ set field được truyền).
   */
  async grade(
    id: string,
    input: { score: number; feedback?: string | null; graderId: string | null },
  ): Promise<ExerciseRecord> {
    const existing = await this.getById(id);
    if (!existing) throw AppError.notFound('exercise');

    return this.updateReturning(id, {
      gradeScore: input.score,
      gradeFeedback: input.feedback ?? null,
      gradedBy: input.graderId,
      status: 'graded',
      updatedAt: new Date().toISOString(),
    });
  }

  /**
   * Tham vấn viên yêu cầu thân chủ **nộp lại** bài (đường nộp cũ, một lượt).
   *
   * ## Vì sao cần endpoint riêng
   *
   * Bài nộp kiểu cũ (`exercises.answer` + `gradeScore`) không có
   * `exercise_versions` để gắn `review`. Đường nộp có phiên bản đã có
   * `action: 'revision'` trong `POST /:id/work/review`; bài cũ thì cần một
   * thao tác tương đương mà **không** đụng tới `answer` (bài nộp vẫn phải còn
   * để thân chủ xem lại và sửa).
   *
   * ## Trạng thái sau khi gọi
   *
   * `status = 'revision_requested'`, `gradeScore = null` (không còn điểm cũ
   * gây hiểu nhầm là đã chấm), `gradeFeedback` = lý do yêu cầu nộp lại,
   * `gradedBy` = người yêu cầu. Khi thân chủ nộp lại, `markSubmitted` đưa
   * trạng thái về `submitted` như bình thường.
   */
  async requestRevision(
    id: string,
    input: { actor: { id: string; role: string }; feedback: string },
  ): Promise<ExerciseRecord> {
    const existing = await this.getById(id);
    if (!existing) throw AppError.notFound('exercise');
    assertExerciseOwner(existing, input.actor);
    if (!existing.submittedAt || !existing.answer) {
      throw AppError.validation({}, 'Bài tập này chưa có bài nộp để yêu cầu nộp lại.');
    }
    return this.updateReturning(id, {
      status: 'revision_requested',
      gradeScore: null,
      gradeFeedback: input.feedback,
      gradedBy: input.actor.id,
      updatedAt: new Date().toISOString(),
    });
  }

  /**
   * Tham vấn viên sửa bài tập **mình giao**.
   *
   * ## Phân quyền
   *
   * Chỉ `therapist` sở hữu bài (`exercises.counselor_id = actor.id`) được sửa.
   * `supervisor`/`admin` cũng được sửa (vai trò quản lý), nhưng bệnh nhân thì
   * **không** — bệnh nhân không tự sửa đề bài của mình.
   *
   * ## Vì sao KHÔNG cho đổi `worksheetSnapshot` sau khi đã nộp
   *
   * `worksheet_snapshot` là provenance: bài nộp validate theo đúng schema lúc
   * giao. Đổi snapshot sau khi bệnh nhân đã nộp → bài nộp cũ không còn khớp
   * schema → validate fail, bệnh nhân mất bài đã làm. Vì vậy đã nộp thì khoá
   * (409) — tham vấn viên muốn đổi thì xoá rồi giao lại.
   *
   * ## Vì sao không đụng `answer` / `submittedAt` / `grade_*`
   *
   * Bài đã nộp là **dữ liệu lâm sàng của bệnh nhân**. Sửa tiêu đề / hạn nộp
   * không được làm mất bài nộp hay điểm đã chấm — chỉ UPDATE đúng cột được
   * yêu cầu.
   */
  async update(
    id: string,
    input: {
      actor: { id: string; role: string };
      title?: string;
      description?: string | null;
      dueDate?: string | null;
      allowLateSubmission?: boolean;
      materials?: SessionMaterial[];
      worksheetSnapshot?: WorksheetSnapshot | null;
    },
  ): Promise<ExerciseRecord> {
    const existing = await this.getById(id);
    if (!existing) throw AppError.notFound('exercise');
    assertExerciseOwner(existing, input.actor);

    const updates: Partial<typeof exercises.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    if (input.title !== undefined) updates.title = input.title;
    if (input.description !== undefined) updates.description = input.description;
    if (input.dueDate !== undefined) updates.dueDate = input.dueDate;
    if (input.allowLateSubmission !== undefined) {
      updates.allowLateSubmission = input.allowLateSubmission;
    }
    if (input.materials !== undefined) {
      // `materials` là ntext JSON — dùng lại serializer của domain session để
      // dạng lưu giống hệt lúc tạo bài.
      updates.materials = serializeMaterials(input.materials);
    }
    if (input.worksheetSnapshot !== undefined) {
      // Bài đã nộp → khoá schema worksheet (xem giải thích ở trên).
      if (
        existing.submittedAt ||
        existing.status === 'submitted' ||
        existing.status === 'graded' ||
        existing.status === 'revision_requested'
      ) {
        throw AppError.conflict(
          'Không thể đổi worksheet sau khi bệnh nhân đã nộp bài. Hãy xoá bài và giao lại.',
        );
      }
      updates.worksheetSnapshot = input.worksheetSnapshot
        ? JSON.stringify(input.worksheetSnapshot)
        : null;
    }

    return this.updateReturning(id, updates);
  }

  /**
   * Xoá mềm bài tập — set `exercises.deleted_at`.
   *
   * ## Vì sao KHÔNG xoá vật lý
   *
   * Bài đã nộp có lịch sử ở `exercise_versions` + `exercises.answer` +
   * `exercises.grade_*`. Xoá vật lý sẽ mất dữ liệu lâm sàng và vi phạm FK
   * (`exercise_versions.exercise_id` → `exercises.id`). Cột `deleted_at` **đã
   * có sẵn** trong schema nên không cần migration.
   *
   * Bài đã nộp vẫn giữ nguyên `answer` / `submitted_at` / `grade_*` / các
   * `exercise_versions` — lịch sử bảo toàn.
   */
  async softDelete(
    id: string,
    input: { actor: { id: string; role: string } },
  ): Promise<ExerciseRecord> {
    const existing = await this.getById(id);
    if (!existing) throw AppError.notFound('exercise');
    assertExerciseOwner(existing, input.actor);

    const now = new Date().toISOString();
    const rows = await this.db
      .update(exercises)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(exercises.id, id), isNull(exercises.deletedAt)))
      .output();

    const row = rows[0];
    if (!row) throw AppError.notFound('exercise');

    const [record] = await this.attachSessionNumbers([row]);
    if (!record) throw new Error('[exercises] Could not map the freshly deleted row');
    return record;
  }

  // ---------------------------------------------------------------- internals

  /** UPDATE + trả về row đã cập nhật (MSSQL dùng `.output()`). */
  private async updateReturning(
    id: string,
    updates: Partial<typeof exercises.$inferInsert>,
  ): Promise<ExerciseRecord> {
    const rows = await this.db
      .update(exercises)
      .set(updates)
      .where(and(eq(exercises.id, id), isNull(exercises.deletedAt)))
      .output();

    const row = rows[0];
    if (!row) throw AppError.notFound('exercise');

    const [record] = await this.attachSessionNumbers([row]);
    if (!record) throw new Error('[exercises] Could not map the freshly updated row');
    return record;
  }

  /** Id các bệnh nhân đang được gán cho counselor (hồ sơ chưa xoá). */
  private async listAssignedClientIds(counselorId: string): Promise<string[]> {
    const rows = await this.db
      .select({ userId: clientProfiles.userId })
      .from(clientProfiles)
      .where(
        and(eq(clientProfiles.assignedCounselorId, counselorId), isNull(clientProfiles.deletedAt)),
      );
    return rows.map((r) => r.userId);
  }

  /** `users.id` có tồn tại không — tránh lỗi FK 500 khi clientId sai. */
  private async userExists(id: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: users.id })
      .top(1)
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)));
    return rows.length > 0;
  }

  /**
   * Gắn `sessionNumber` cho nhiều bài bằng **1** query (tránh N+1).
   *
   * Row không có `sessionId` hoặc session đã soft-delete → `null`.
   */
  private async attachSessionNumbers(rows: ExerciseRow[]): Promise<ExerciseRecord[]> {
    if (rows.length === 0) return [];

    const sessionIds = Array.from(
      new Set(
        rows
          .map((r) =>
            typeof r.sessionId === 'string' && r.sessionId.length > 0 ? r.sessionId : null,
          )
          .filter((v): v is string => v !== null),
      ),
    );

    const numberBySessionId = new Map<string, number>();
    if (sessionIds.length > 0) {
      // `inArray` rỗng sẽ sinh SQL sai → chỉ query khi có id.
      const sessionRows = await this.db
        .select({ id: curriculumSessions.id, number: curriculumSessions.number })
        .from(curriculumSessions)
        .where(
          and(
            inArray(curriculumSessions.id, sessionIds),
            // Session đã xoá → trả `null` cho FE, không lộ dữ liệu xoá.
            isNull(curriculumSessions.deletedAt),
          ),
        );

      for (const s of sessionRows) numberBySessionId.set(s.id, s.number);
    }

    // Tên bệnh nhân: 1 query cho cả lô (tránh N+1). Bác sĩ chấm bài chỉ thấy
    // `Biệt danh (@mã)` — không phải tên pháp lý.
    const clientIds = Array.from(new Set(rows.map((r) => r.clientId)));
    const nameByClientId = new Map<string, string>();
    const userRows = await this.db
      .select({ id: users.id, nickname: users.nickname, uniqueCode: users.uniqueCode })
      .from(users)
      .where(inArray(users.id, clientIds));
    for (const u of userRows) {
      nameByClientId.set(u.id, formatDisplayIdentity(u.nickname, u.uniqueCode));
    }

    return rows.map((row) => ({
      id: row.id,
      clientId: row.clientId,
      counselorId: row.counselorId,
      title: row.title,
      description: row.description,
      materials: parseMaterials(row.materials),
      dueDate: row.dueDate,
      allowLateSubmission: row.allowLateSubmission,
      sessionId: row.sessionId,
      status: row.status as ExerciseStatus,
      submittedAt: row.submittedAt,
      answer: parseAnswer(row.answer),
      worksheetSnapshot: parseWorksheetSnapshot(row.worksheetSnapshot),
      gradeScore: row.gradeScore,
      gradeFeedback: row.gradeFeedback,
      // Cột DB là `graded_by` — map sang tên `gradedById` cho khớp hợp đồng cũ.
      gradedById: row.gradedBy,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      sessionNumber: row.sessionId ? (numberBySessionId.get(row.sessionId) ?? null) : null,
      clientName: nameByClientId.get(row.clientId) ?? null,
    }));
  }
}

/** Row thô của Drizzle — `answer` là JSON string, timestamp là ISO string. */
type ExerciseRow = typeof exercises.$inferSelect;

/**
 * Chặn tham vấn viên không phụ trách sửa/xoá bài của người khác.
 *
 * - `therapist` → chỉ bài **mình giao** (`counselor_id = actor.id`).
 * - `supervisor` / `admin` → được phép (vai trò quản lý, quyền giám sát).
 * - Bệnh nhân (`client`) → **không** được sửa/xoá đề bài của mình.
 *
 * Bài không có `counselor_id` (giao từ hệ thống cũ) thì tham vấn viên nào
 * cũng không sửa được → 403 an toàn hơn là cho sửa bài của nhau.
 */
function assertExerciseOwner(
  exercise: Pick<ExerciseRecord, 'counselorId'>,
  actor: { id: string; role: string },
): void {
  if (actor.role === 'supervisor' || actor.role === 'admin') return;
  if (actor.role !== 'therapist') {
    throw AppError.forbidden('Bạn không có quyền thực hiện thao tác này');
  }
  if (!exercise.counselorId || exercise.counselorId !== actor.id) {
    throw AppError.forbidden('Bài tập này không thuộc phạm vi phụ trách của bạn.');
  }
}

/**
 * `ntext` → object. Trả `null` nếu NULL/rỗng/JSON hỏng.
 *
 * Nuốt lỗi parse thay vì ném: dữ liệu hỏng 1 row không được làm sập
 * `GET /exercises` cho toàn bộ bệnh nhân.
 */
function parseAnswer(raw: string | null): Record<string, unknown> | null {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
