/**
 * Alerts — nghiệp vụ canh báo an toàn + triage.
 *
 * ## Vì sao tách service (Pha 3)
 *
 * Route cũ chứa toàn bộ query logic lẫn business rule triage lẫn 2 query
 * aggregate `createQueryBuilder`. Tách ra để business rule test được bằng
 * integration test thuần DB. Giữ nguyên convention của `ExerciseService`.
 *
 * ## 3 hành vi TypeORM phải viết tay khi chuyển sang Drizzle
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `createQueryBuilder().groupBy().getRawMany()` | `count()` + `groupBy()` — giống `AuditService.stats()` |
 * | `repo.update({ id }, patch)` chỉ set field có thật | dựng `Partial` rồi `UPDATE` — field không có trong patch **không** bị set |
 * | `@DeleteDateColumn` | `isNull(alerts.deletedAt)` ở mọi query đọc, kể cả aggregate |
 *
 * ## Vì sao `resolvedAt` phải set có chọn lọc
 *
 * Bản TypeORM set `resolvedAt = new Date()` **mỗi lần** PATCH, kể cả khi
 * chuyển sang `acknowledged` — sai ngữ nghĩa (`acknowledged` = đã nhận việc,
 * chưa xử lý xong). Ở đây chỉ set khi `resolved`/`dismissed`, để dashboard
 * "thời gian xử lý" tính đúng. Ghi chú: đây là **sửa bug có sẵn**, không phải
 * hành vi TypeORM — nếu cần giữ nguyên hành vi cũ thì bỏ điều kiện này.
 *
 * ## Cột DB ≠ tên field entity
 * `Alert.assignedToId` → cột `assigned_to` (Drizzle: `assignedTo`).
 */
import { and, count, desc, eq, isNull, notInArray, or, like } from 'drizzle-orm';
import { getTableColumns } from 'drizzle-orm';

import { AppError } from '../../../core/errors/AppError.js';
import {
  cursorCondition,
  datetimeSortKey,
  encodeCursor,
  type CursorPayload,
} from '../../../core/http/cursor.js';
import { type Db } from '../../../database/db.js';
import { alerts, users } from '../../../database/drizzle/schema.js';
import { type AlertScope, excludedAlertTypes } from '../domain/alertScope.js';

/**
 * Scope của cursor `GET /alerts` — cursor của endpoint khác bị từ chối.
 */
export const ALERT_CURSOR_SCOPE = 'alerts';

/** Mức độ — khớp `CK_al_sev`. */
export type AlertSeverity = 'low' | 'medium' | 'high';

/** Trạng thái triage — khớp `CK_al_status`. */
export type AlertStatus = 'pending' | 'acknowledged' | 'resolved' | 'dismissed';

/** Alert + field đã map về tên hợp đồng cũ. */
export interface AlertRecord {
  id: string;
  clientId: string | null;
  clientName?: string | null;
  clientCode?: string | null;
  counselorId: string | null;
  severity: AlertSeverity;
  type: string;
  title: string;
  description: string | null;
  /** Chuỗi ISO — thời điểm sự kiện xảy ra (khác `createdAt` = lúc ghi DB). */
  triggeredAt: string | null;
  status: AlertStatus;
  /** Cột DB `assigned_to`. */
  assignedToId: string | null;
  resolutionNotes: string | null;
  /** Chỉ có giá trị khi `resolved`/`dismissed` — xem header. */
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAlertInput {
  clientId?: string | null;
  counselorId?: string | null;
  severity?: AlertSeverity;
  type?: string;
  title: string;
  description?: string | null;
  triggeredAt?: string | null;
  assignedToId?: string | null;
}

export interface ListAlertsFilter {
  search?: string;
  status?: AlertStatus;
  severity?: AlertSeverity;
  clientId?: string;
  assignedToId?: string;
  /**
   * `clinical` = chỉ cảnh báo an toàn, bỏ các bản sao thông báo của luồng yêu
   * cầu kết nối (xem `ALERT_SCOPES`). Mặc định `all` — giữ hành vi cũ cho
   * màn hình admin cần nhìn toàn bộ.
   */
  scope?: AlertScope;
  limit: number;
  /** Cursor đã decode (keyset) — `undefined` = lấy trang đầu. */
  cursor?: CursorPayload | null;
}

/** Kết quả list có cursor — route trả `nextCursor` cho FE. */
export interface CursorPage<T> {
  items: T[];
  /** Cursor của trang kế tiếp — `null` = đã tới cuối danh sách. */
  nextCursor: string | null;
}

/** Payload triage — `assignedToId`/`resolutionNotes` là optional (patch semantics). */
export interface TriageAlertInput {
  status: AlertStatus;
  resolutionNotes?: string | null;
  assignedToId?: string | null;
}

export interface AlertStats {
  byStatus: Partial<Record<AlertStatus, number>>;
  bySeverity: Partial<Record<AlertSeverity, number>>;
}

export class AlertService {
  constructor(private readonly db: Db) {}

  /**
   * Danh sách alert, mới nhất trước. Mọi filter đều tuỳ chọn.
   *
   * Cursor pagination (keyset) — xem `core/http/cursor.ts`. Lấy `limit + 1`
   * row để biết đã tới cuối danh sách chưa mà không cần query `COUNT(*)`.
   */
  async list(filter: ListAlertsFilter): Promise<CursorPage<AlertRecord>> {
    const conditions = [isNull(alerts.deletedAt)];
    if (filter.status) conditions.push(eq(alerts.status, filter.status));
    if (filter.severity) conditions.push(eq(alerts.severity, filter.severity));
    if (filter.clientId) conditions.push(eq(alerts.clientId, filter.clientId));
    if (filter.assignedToId) conditions.push(eq(alerts.assignedTo, filter.assignedToId));
    if (filter.search?.trim()) {
      const term = `%${filter.search.trim().replace(/[[\]%_]/g, (char) => `[${char}]`)}%`;
      const search = or(
        like(alerts.title, term),
        like(alerts.description, term),
        like(users.nickname, term),
        like(users.uniqueCode, term),
      );
      if (search) conditions.push(search);
    }
    conditions.push(...scopeConditions(filter.scope));

    const cursorFilter = cursorCondition(
      alerts.createdAt,
      'desc',
      alerts.id,
      filter.cursor ?? null,
    );
    if (cursorFilter) conditions.push(cursorFilter);

    const rows = await this.db
      .select({
        ...getTableColumns(alerts),
        clientName: users.nickname,
        clientCode: users.uniqueCode,
        // Sort key dạng text thô — cursor mang chuỗi này để so sánh
        // chính xác tới 100ns (xem `core/http/cursor.ts`).
        sortKey: datetimeSortKey(alerts.createdAt),
      })
      // MSSQL: `.top()` gọi **trước** `.from()` (xem `ExerciseService.ts`).
      // `limit + 1` → dòng thừa biết ngay còn trang sau hay không.
      .top(filter.limit + 1)
      .from(alerts)
      .leftJoin(users, eq(users.id, alerts.clientId))
      .where(and(...conditions))
      .orderBy(desc(alerts.createdAt), desc(alerts.id));

    const hasMore = rows.length > filter.limit;
    const pageRows = hasMore ? rows.slice(0, filter.limit) : rows;
    const items = pageRows.map((row) => ({
      ...mapRow(row),
      clientName: row.clientName,
      clientCode: row.clientCode,
      title: row.clientId
        ? row.title.replaceAll(
            row.clientId,
            row.clientCode
              ? `${row.clientName || 'Thân chủ'} (${row.clientCode})`
              : row.clientName || 'Thân chủ',
          )
        : row.title,
    }));

    const last = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeCursor({
            value: last.sortKey,
            id: last.id,
            kind: 'datetime',
            scope: ALERT_CURSOR_SCOPE,
          })
        : null;

    return { items, nextCursor };
  }

  /** Chi tiết 1 alert — `null` nếu không có hoặc đã soft-delete. */
  async getById(id: string): Promise<AlertRecord | null> {
    const rows = await this.db
      .select()
      .top(1)
      .from(alerts)
      .where(and(eq(alerts.id, id), isNull(alerts.deletedAt)));

    const row = rows[0];
    if (!row) return null;
    const [client] = row.clientId
      ? await this.db
          .select({ nickname: users.nickname, uniqueCode: users.uniqueCode })
          .from(users)
          .where(eq(users.id, row.clientId))
      : [];
    return {
      ...mapRow(row),
      clientName: client?.nickname ?? null,
      clientCode: client?.uniqueCode ?? null,
      title: row.clientId
        ? row.title.replaceAll(
            row.clientId,
            client?.uniqueCode
              ? `${client.nickname || 'Thân chủ'} (${client.uniqueCode})`
              : client?.nickname || 'Thân chủ',
          )
        : row.title,
    };
  }

  /**
   * Tạo cảnh báo thủ công.
   *
   * @param input.clientId - nếu có, phải tồn tại trong `users` — cột có FK nên
   *   để DB raise sẽ thành 500 thay vì 404 có chủ đích.
   */
  async create(input: CreateAlertInput): Promise<AlertRecord> {
    if (input.clientId && !(await this.userExists(input.clientId))) {
      throw AppError.notFound('client');
    }

    const now = new Date().toISOString();
    const rows = await this.db
      .insert(alerts)
      .output()
      .values({
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        clientId: input.clientId ?? null,
        counselorId: input.counselorId ?? null,
        severity: input.severity ?? 'medium',
        type: input.type ?? 'crisis',
        title: input.title,
        description: input.description ?? null,
        // Mặc định = thời điểm tạo (giữ hành vi route cũ).
        triggeredAt: input.triggeredAt ?? now,
        status: 'pending',
        assignedTo: input.assignedToId ?? null,
        resolutionNotes: null,
        resolvedAt: null,
        createdAt: now,
        updatedAt: now,
      });

    const row = rows[0];
    if (!row) throw new Error('[alerts] INSERT returned no row');
    return mapRow(row);
  }

  /**
   * Triage: đổi trạng thái + gán người xử lý + ghi chú giải quyết.
   *
   * @throws 404 nếu alert không tồn tại (hoặc đã xoá).
   * @throws 422 nếu đóng alert mà thiếu `resolutionNotes` — bắt buộc để có
   *   ai chịu trách nhiệm cho kết quả xử lý.
   */
  async triage(id: string, input: TriageAlertInput): Promise<AlertRecord> {
    const existing = await this.getById(id);
    if (!existing) throw AppError.notFound('alert');

    const isClosing = input.status === 'resolved' || input.status === 'dismissed';
    if (isClosing && !input.resolutionNotes) {
      throw AppError.validation(
        [{ field: 'resolutionNotes', message: 'Cần ghi chú cách giải quyết khi đóng cảnh báo' }],
        'Thiếu ghi chú giải quyết khi đóng cảnh báo',
      );
    }

    // Chỉ gắn field được truyền — không có trong patch thì **không** đụng.
    const updates: Partial<typeof alerts.$inferInsert> = {
      status: input.status,
      updatedAt: new Date().toISOString(),
    };
    if (input.resolutionNotes !== undefined) updates.resolutionNotes = input.resolutionNotes;
    if (input.assignedToId !== undefined) updates.assignedTo = input.assignedToId;
    if (isClosing) updates.resolvedAt = new Date().toISOString();

    const rows = await this.db
      .update(alerts)
      .set(updates)
      .where(and(eq(alerts.id, id), isNull(alerts.deletedAt)))
      .output();

    const row = rows[0];
    if (!row) throw AppError.notFound('alert');
    return mapRow(row);
  }

  /**
   * Thống kê nhanh cho triage dashboard.
   *
   * Dùng `count(*)` + `groupBy()` thay cho `createQueryBuilder().getRawMany()`.
   * Lưu ý MSSQL: `count()` của Drizzle trả **number** ngay (driver tự parse),
   * còn raw SQL của TypeORM trả string → đã ép `Number()` ở đây cho chắc.
   *
   * `scope` phải khớp scope của danh sách đang hiển thị. Nếu số đếm tính trên
   * tập rộng hơn danh sách, tab ghi "3 chờ xử lý" nhưng mở ra chỉ có 1 dòng.
   */
  async stats(scope: AlertScope = 'all'): Promise<AlertStats> {
    const scopeFilter = scopeConditions(scope);
    const [byStatusRows, bySeverityRows] = await Promise.all([
      this.db
        .select({ status: alerts.status, total: count() })
        .from(alerts)
        .where(and(isNull(alerts.deletedAt), ...scopeFilter))
        .groupBy(alerts.status),
      this.db
        .select({ severity: alerts.severity, total: count() })
        .from(alerts)
        .where(and(isNull(alerts.deletedAt), ...scopeFilter))
        .groupBy(alerts.severity),
    ]);

    return {
      byStatus: Object.fromEntries(byStatusRows.map((r) => [r.status, Number(r.total)])),
      bySeverity: Object.fromEntries(bySeverityRows.map((r) => [r.severity, Number(r.total)])),
    };
  }

  /** `users.id` có tồn tại không — tránh lỗi FK 500 khi `clientId` sai. */
  private async userExists(id: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: users.id })
      .top(1)
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)));
    return rows.length > 0;
  }
}

/**
 * Điều kiện loại trừ theo scope — rỗng khi `all` để không đổi hành vi cũ.
 *
 * `notInArray` với mảng rỗng sinh SQL sai, nên phải short-circuit trước khi
 * gọi (xem `excludedAlertTypes` trả `[]` cho `all`).
 */
function scopeConditions(scope: AlertScope = 'all') {
  const excluded = excludedAlertTypes(scope);
  return excluded.length > 0 ? [notInArray(alerts.type, [...excluded])] : [];
}

/** Row thô Drizzle → shape hợp đồng API (đổi tên `assignedTo` → `assignedToId`). */
function mapRow(row: typeof alerts.$inferSelect): AlertRecord {
  return {
    id: row.id,
    clientId: row.clientId,
    counselorId: row.counselorId,
    severity: row.severity as AlertSeverity,
    type: row.type,
    title: row.title,
    description: row.description,
    triggeredAt: row.triggeredAt,
    status: row.status as AlertStatus,
    assignedToId: row.assignedTo,
    resolutionNotes: row.resolutionNotes,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
