import { and, count, desc, eq, gte, isNotNull, isNull, like, lte, or, sql } from 'drizzle-orm';
import { type Db } from '../../../database/db.js';
import { auditLogs, users } from '../../../database/drizzle/schema.js';
import type { AuditInput, AuditRecorder } from './AuditRecorder.js';

/** Re-export contract để code cũ import `AuditInput` từ đây vẫn chạy. */
export type { AuditInput, AuditRecorder } from './AuditRecorder.js';

export interface AuditStats {
  totalLogs: number;
  last24h: number;
  byAction: Record<string, number>;
  byEntity: Record<string, number>;
  topActors: {
    actorId: string;
    count: number;
    actorFullName?: string | null;
    actorName?: string | null;
    actorCode?: string | null;
  }[];
  byDay: { date: string; count: number }[];
  /**
   * Mốc bắt đầu của cửa sổ 30 ngày (ISO) — dùng cho biểu đồ.
   *
   * `byDay` chỉ chứa những ngày CÓ dữ liệu. Client cần mốc này để zero-fill
   * thành chuỗi ngày liên tục, và để hai bên không lệch nhau khi đổi số ngày
   * hoặc khi request rơi qua đêm.
   */
  from: string;
}

/**
 * Row audit trả về cho client.
 *
 * ## Vì sao không trả `AuditLog` (entity) nữa
 *
 * Bản TypeORM trả entity có `metadata` kiểu `simple-json` → đã parse sẵn
 * thành object. Drizzle không có codec JSON cho MSSQL (cột là `ntext`) nên
 * ta parse ở đây, giữ **cùng shape** để route `audit.routes.ts` không phải
 * đổi gì:
 * - `createdAt`/`updatedAt` là **chuỗi ISO** (`Date` → JSON ra cũng là chuỗi
 *   ISO, nên `res.json()` giống hệt bản cũ — client không nhận thấy khác biệt).
 * - `metadata` là `Record<string, unknown> | null`; JSON hỏng → `null`
 *   thay vì làm sập endpoint.
 */
export interface AuditRow {
  id: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  actorId: string | null;
  actorFullName?: string | null;
  actorName?: string | null;
  actorCode?: string | null;
  action: string;
  entity: string;
  entityId: string;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface AuditListFilters {
  entity?: string;
  entityId?: string;
  actorId?: string;
  actorQuery?: string;
  userId?: string;
  from?: string;
  to?: string;
  limit?: number;
  page?: number;
  action?: string;
}

/**
 * Audit trail — bắt buộc cho app sức khỏe tâm thần.
 *
 * QUY TẮC: chỉ lưu metadata (điểm số, cờ khủng hoảng), TUYỆT ĐỐI KHÔNG lưu
 * nội dung clinical note / đáp án bệnh nhân.
 *
 * ## Lịch sử
 *
 * - Pha 2: `DrizzleAuditService` chỉ có `record()` cho module đã migrate.
 * - Pha 5: class này gộp cả API đọc (`list`, `stats`, `listWithDateRange`,
 *   `purgeOlderThan`) và **thay thế** `DrizzleAuditService`.
 *
 * Vì sao gộp thay vì giữ 2 class: sau khi gỡ TypeORM không còn lý do giữ
 * implementation song song — `AuditRecorder` vẫn giữ làm contract nhỏ cho
 * module chỉ cần ghi log.
 */
export class AuditService implements AuditRecorder {
  constructor(private readonly db: Db) {}

  async record(input: AuditInput): Promise<void> {
    const now = new Date().toISOString();
    await this.db.insert(auditLogs).values({
      id: newAuditId(),
      actorId: input.actorId,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId,
      // `metadata` là `ntext` → lưu JSON string. `undefined` (không truyền)
      // = NULL, còn `null` cũng = NULL — dùng `?? null` cho rõ ràng.
      metadata: input.metadata ? JSON.stringify(input.metadata) : null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      createdAt: now,
      updatedAt: now,
    });
  }

  async list(filters: AuditListFilters): Promise<AuditRow[]> {
    const limit = Math.min(filters.limit ?? 100, 500);
    const rows = await this.db
      .select({
        log: auditLogs,
        actorFullName: users.fullName,
        actorName: users.nickname,
        actorCode: users.uniqueCode,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorId))
      .where(this.buildWhere(filters))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .offset((Math.max(1, filters.page ?? 1) - 1) * limit)
      .fetch(limit);

    return rows.map((row) => ({
      ...toAuditRow(row.log),
      actorFullName: row.actorFullName,
      actorName: row.actorName,
      actorCode: row.actorCode,
    }));
  }

  /**
   * List kèm TỔNG số bản ghi khớp filter (không bị giới hạn bởi `limit`).
   *
   * Vì sao cần: `GET /audit` chỉ có `limit` không có offset. Nếu `count` trả
   * `rows.length` thì client luôn thấy "50 / 50" dù DB có hàng trăm nghìn
   * dòng — UI không biết đang xem trang đầu hay toàn bộ.
   *
   * Hai query chạy song song (`Promise.all`) thay vì `COUNT(*) OVER()`:
   * window function phải quét toàn bảng còn `COUNT` dùng được index, và
   * driver `mssql` của Drizzle không map được window function khi có `.top()`.
   */
  async listWithTotal(filters: AuditListFilters): Promise<{ rows: AuditRow[]; total: number }> {
    const [rows, totalResult] = await Promise.all([
      this.list(filters),
      this.db.select({ n: count() }).from(auditLogs).where(this.buildWhere(filters)),
    ]);

    return { rows, total: Number(totalResult[0]?.n ?? 0) };
  }

  /** Stats dashboard — admin only. */
  async stats(): Promise<AuditStats> {
    const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
    const thirtyDaysAgo = new Date(
      `${new Date(Date.now() + 7 * 3_600_000 - 29 * 86_400_000).toISOString().slice(0, 10)}T00:00:00+07:00`,
    ).toISOString();

    const [totalResult] = await this.db.select({ n: count() }).from(auditLogs);
    const [last24hResult] = await this.db
      .select({ n: count() })
      .from(auditLogs)
      .where(gte(auditLogs.createdAt, dayAgo));

    const byActionRows = await this.db
      .select({ action: auditLogs.action, cnt: count() })
      .top(20)
      .from(auditLogs)
      .groupBy(auditLogs.action)
      .orderBy(desc(count()));

    const byEntityRows = await this.db
      .select({ entity: auditLogs.entity, cnt: count() })
      .top(20)
      .from(auditLogs)
      .groupBy(auditLogs.entity)
      .orderBy(desc(count()));

    const topActorsRows = await this.db
      .select({ actorId: auditLogs.actorId, cnt: count() })
      .top(10)
      .from(auditLogs)
      .where(isNotNull(auditLogs.actorId))
      .groupBy(auditLogs.actorId)
      .orderBy(desc(count()));

    // `FORMAT(createdAt, 'yyyy-MM-dd')` — raw SQL trả string, giống hệt
    // `getRawMany` của TypeORM.
    const dayExpr = sql<string>`CONVERT(varchar(10), DATEADD(hour, 7, ${auditLogs.createdAt}), 23)`;
    const byDayRows = await this.db
      .select({ date: dayExpr, cnt: count() })
      .from(auditLogs)
      .where(gte(auditLogs.createdAt, thirtyDaysAgo))
      .groupBy(dayExpr)
      .orderBy(dayExpr);

    const actorIdentities =
      topActorsRows.length === 0
        ? []
        : await this.db
            .select({
              id: users.id,
              actorFullName: users.fullName,
              actorName: users.nickname,
              actorCode: users.uniqueCode,
            })
            .from(users)
            .where(
              or(
                ...topActorsRows
                  .filter((row) => row.actorId !== null)
                  .map((row) => eq(users.id, row.actorId!)),
              ),
            );

    return {
      totalLogs: Number(totalResult?.n ?? 0),
      last24h: Number(last24hResult?.n ?? 0),
      byAction: Object.fromEntries(byActionRows.map((r) => [r.action, Number(r.cnt)])),
      byEntity: Object.fromEntries(byEntityRows.map((r) => [r.entity, Number(r.cnt)])),
      topActors: topActorsRows
        // `actorId` non-null do `where isNotNull` nhưng TS không suy ra được.
        .filter((r): r is { actorId: string; cnt: number } => r.actorId !== null)
        .map((r) => ({
          ...actorIdentities.find((actor) => actor.id === r.actorId),
          actorId: r.actorId,
          count: Number(r.cnt),
        })),
      byDay: byDayRows.map((r) => ({ date: r.date, count: Number(r.cnt) })),
      from: new Date(new Date(thirtyDaysAgo).getTime() + 7 * 3_600_000).toISOString(),
    };
  }

  /** Xoá audit log cũ hơn ngày chỉ định. Trả về số row đã xoá. */
  async purgeOlderThan(beforeDate: Date): Promise<number> {
    // Driver `mssql` trả `IResult.rowsAffected: number[]` (mỗi statement 1
    // phần tử) — khác TypeORM `DeleteResult.affected`. Cần `.execute()` để
    // nhận chính `IResult` thay vì `MsSqlQueryResult`.
    const result = await this.db
      .delete(auditLogs)
      .where(sql`${auditLogs.createdAt} < ${beforeDate.toISOString()}`)
      .execute();
    return rowsAffected(result);
  }

  /**
   * List có date range — dùng cho CSV export.
   * KHÔNG limit ở đây, caller tự truyền limit (max 50,000).
   */
  async listWithDateRange(opts: { from: Date; to: Date; limit: number }): Promise<AuditRow[]> {
    const rows = await this.db
      .select()
      .top(opts.limit)
      .from(auditLogs)
      .where(
        and(
          gte(auditLogs.createdAt, opts.from.toISOString()),
          lte(auditLogs.createdAt, opts.to.toISOString()),
        ),
      )
      .orderBy(auditLogs.createdAt);

    return rows.map(toAuditRow);
  }

  /* -------------------------------------------------------------- internals */

  /**
   * Dựng điều kiện `WHERE` từ filter — dùng chung cho `list` và
   * `listWithTotal` để 2 query luôn thống nhất.
   *
   * Chỉ gắn điều kiện có thật: `and()` bỏ qua `undefined` nên không cần
   * dựng mảng điều kiện thủ công (khác với `and(...[])` rỗng).
   */
  private buildWhere(filters: AuditListFilters) {
    return and(
      isNull(auditLogs.deletedAt),
      filters.action !== undefined ? eq(auditLogs.action, filters.action) : undefined,
      filters.entity !== undefined ? eq(auditLogs.entity, filters.entity) : undefined,
      filters.entityId !== undefined ? eq(auditLogs.entityId, filters.entityId) : undefined,
      filters.actorId !== undefined ? eq(auditLogs.actorId, filters.actorId) : undefined,
      filters.actorQuery?.trim()
        ? or(
            eq(auditLogs.actorId, filters.actorQuery.trim()),
            sql`exists (${this.db
              .select({ id: users.id })
              .from(users)
              .where(
                and(
                  eq(users.id, auditLogs.actorId),
                  or(
                    like(
                      users.fullName,
                      `%${filters.actorQuery.trim().replace(/[[\]%_]/g, '[$&]')}%`,
                    ),
                    like(
                      users.nickname,
                      `%${filters.actorQuery.trim().replace(/[[\]%_]/g, '[$&]')}%`,
                    ),
                    like(
                      users.uniqueCode,
                      `%${filters.actorQuery
                        .trim()
                        .replace(/^@/, '')
                        .replace(/[[\]%_]/g, '[$&]')}%`,
                    ),
                  ),
                ),
              )})`,
          )
        : undefined,
      // Audit "liên quan tới user": vừa là actor (người thực hiện), vừa là
      // entity_id (đối tượng bị tác động). Dùng cho tab "Hành vi" trên trang
      // detail người dùng.
      filters.userId !== undefined
        ? sql`(${auditLogs.actorId} = ${filters.userId} OR ${auditLogs.entityId} = ${filters.userId})`
        : undefined,
      filters.from !== undefined
        ? gte(
            auditLogs.createdAt,
            new Date(
              filters.from.length === 10 ? `${filters.from}T00:00:00+07:00` : filters.from,
            ).toISOString(),
          )
        : undefined,
      filters.to !== undefined
        ? lte(
            auditLogs.createdAt,
            new Date(
              filters.to.length === 10 ? `${filters.to}T23:59:59.999+07:00` : filters.to,
            ).toISOString(),
          )
        : undefined,
    );
  }
}

/** ID cho row audit mới — giữ prefix `au-` cho đồng nhất với seed hiện có. */
function newAuditId(): string {
  return `au-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Map row thô của Drizzle → `AuditRow`.
 *
 * Quan trọng: `metadata` parse lỗi → `null` (nuốt lỗi), vì 1 row JSON hỏng
 * không được làm sập cả endpoint `GET /audit/stats`.
 */
function toAuditRow(row: typeof auditLogs.$inferSelect): AuditRow {
  return {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
    actorId: row.actorId,
    action: row.action,
    entity: row.entity,
    entityId: row.entityId,
    metadata: parseJsonObject(row.metadata),
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
  };
}

/** Parse cột `ntext` thành object; JSON hỏng hoặc không phải object → `null`. */
function parseJsonObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Số row bị ảnh hưởng từ `IResult` của driver `mssql`.
 *
 * `rowsAffected` là mảng (1 phần tử cho 1 statement); đồng thời chấp nhận
 * `rowCount` để không vỡ nếu đổi driver.
 */
function rowsAffected(result: unknown): number {
  if (typeof result !== 'object' || result === null) return 0;
  const r = result as { rowsAffected?: unknown; rowCount?: unknown };
  if (Array.isArray(r.rowsAffected)) {
    return r.rowsAffected.reduce<number>((sum, n) => sum + Number(n ?? 0), 0);
  }
  if (typeof r.rowsAffected === 'number') return r.rowsAffected;
  if (typeof r.rowCount === 'number') return r.rowCount;
  return 0;
}
