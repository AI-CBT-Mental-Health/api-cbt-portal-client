/**
 * @file retentionArchiver — Thực thi 1 policy: archive | purge | anonymize.
 *
 * ADR-002 §10.1: 8 policy rules. Cron gọi `applyPolicy(rule)` mỗi rule.
 * Mỗi lần apply ghi audit log (metadata: entity, rowCount, cutoff, action).
 *
 * ## Pha 4 — đã migrate sang Drizzle
 *
 * Nhận `Db` thay vì `DataSource`:
 *
 * | Hành vi TypeORM | Cách làm ở đây |
 * | --- | --- |
 * | `dataSource.transaction(async em => …)` | `withTx(async tx => …)` của `db.ts` |
 * | `em.query(sql, [params])` với `@0`, `@1` | `tx.execute(sql\`…\`)` — placeholder Drizzle tự sinh |
 * | `${tableName}` nội suy thẳng vào SQL | `sql.identifier(name)` từ **object column** đã khai báo tĩnh |
 * | `AuditService` (TypeORM) | `DrizzleAuditService` — cùng contract `AuditRecorder` |
 * | `repo.update({ entity }, …)` | `tx.update(policies).set(…).where(and(eq(entity), isNull(…)))` |
 *
 * ## Vì sao `archiveBatch` dựng SQL thay vì dùng query builder
 *
 * `INSERT INTO archive.X (…) SELECT … WHERE NOT EXISTS (…)` + `DELETE … WHERE
 * EXISTS (…)` là **set-based**: 1 câu xử lý hết loạt, không kéo hàng chục
 * nghìn row vào RAM (chat 7 năm có thể hàng trăm nghìn row).
 *
 * Query builder của Drizzle không có `INSERT … SELECT … WHERE NOT EXISTS`
 * với bảng đích **có schema khác** (`archive.*`) mà không phải viết tay.
 * Nên ta dựng SQL bằng `sql` template — nhưng **mọi tên bảng/cột đều lấy từ
 * object column Drizzle** (`.name`), không phải từ string người dùng nhập:
 *
 * ```ts
 * await archiveRows(tx, {
 *   sourceTable: chatMessages,           // ← object, không phải 'chat_messages'
 *   archiveTable: archiveChatMessages,   // ← object, không phải 'archive.chat_messages'
 *   columns: [[archiveChatMessages.threadId, chatMessages.threadId], …],
 *   …
 * });
 * ```
 *
 * ⇒ (a) không còn đường SQL injection (bản TypeORM có `${tableName}`);
 * (b) sai tên cột bị TypeScript bắt ngay lúc viết `columns`, vì mỗi phần tử là
 * cặp column object của 2 bảng cụ thể; (c) schema prefix `archive.` do
 * `sql.identifier` escape từ `table[Table.Symbol.Schema]`.
 *
 * ## Về `@DeleteDateColumn`
 *
 * TypeORM tự thêm `deleted_at IS NULL` khi đọc entity. Ở đây:
 *
 * - Nhánh **archive** thêm `isNull(deletedAt)` **tường minh** — giữ đúng hành
 *   vi "chỉ archive row chưa soft-delete".
 * - Nhánh **purge** **không** lọc `deleted_at`, khớp bản TypeORM
 *   (`DELETE FROM notification_logs WHERE created_at < @0` là raw SQL nên
 *   TypeORM không tự chèn điều kiện). Purge là dọn sạch — lọc `deleted_at`
 *   sẽ để lại row đã soft-delete vĩnh viễn.
 */
import {
  and,
  count,
  eq,
  getTableName,
  getTableSchema,
  isNull,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import type { AnyMsSqlColumn, AnyMsSqlTable } from 'drizzle-orm/mssql-core';

import { logger } from '../../../core/logger/logger.js';
import { type Db, withTx } from '../../../database/db.js';
import {
  alerts,
  archiveAlerts,
  archiveAuditLogs,
  archiveChatMessages,
  archiveChatThreads,
  archiveConnectionRequests,
  archiveRefreshTokens,
  archiveTherapySessions,
  auditLogs,
  chatMessages,
  chatThreads,
  connectionRequests,
  dataRetentionPolicies,
  notificationLogs,
  refreshTokens,
  therapySessions,
} from '../../../database/drizzle/schema.js';
import { DrizzleAuditService } from '../../audit/application/DrizzleAuditService.js';
import {
  type RetentionRule,
  cutoffDate,
  DEFAULT_RETENTION_RULES,
  fromRow,
} from '../domain/retentionPolicy.js';

export interface ApplyResult {
  entity: string;
  action: 'archive' | 'purge' | 'anonymize';
  rowCount: number;
  cutoff: Date;
  durationMs: number;
}

export class RetentionArchiver {
  private readonly db: Db;
  private readonly audit: DrizzleAuditService;

  constructor(db: Db) {
    this.db = db;
    this.audit = new DrizzleAuditService(db);
  }

  /** Load rules từ DB (fallback `DEFAULT_RETENTION_RULES` nếu DB rỗng/lỗi). */
  async loadRules(): Promise<RetentionRule[]> {
    try {
      const rows = await this.db
        .select()
        .from(dataRetentionPolicies)
        .where(isNull(dataRetentionPolicies.deletedAt));

      if (rows.length === 0) return DEFAULT_RETENTION_RULES;
      return rows.map(fromRow);
    } catch (err) {
      logger.warn(
        { err },
        'RetentionArchiver.loadRules: failed to read data_retention_policies, using fallback',
      );
      return DEFAULT_RETENTION_RULES;
    }
  }

  /** Áp dụng 1 policy. Trả về kết quả. */
  async applyPolicy(rule: RetentionRule, now: Date = new Date()): Promise<ApplyResult> {
    const start = Date.now();
    const cutoff = cutoffDate(rule.retentionDays, now);

    let rowCount = 0;
    try {
      switch (rule.entity) {
        case 'chat_messages':
          rowCount = rule.action === 'archive' ? await this.archiveChatMessages(cutoff) : 0;
          break;
        case 'chat_threads':
          rowCount = rule.action === 'archive' ? await this.archiveChatThreads(cutoff) : 0;
          break;
        case 'connection_requests':
          rowCount = rule.action === 'archive' ? await this.archiveConnectionRequests(cutoff) : 0;
          break;
        case 'therapy_sessions':
          rowCount = rule.action === 'archive' ? await this.archiveTherapySessions(cutoff) : 0;
          break;
        case 'audit_logs':
          rowCount = rule.action === 'archive' ? await this.archiveAuditLogs(cutoff) : 0;
          break;
        case 'alerts':
          rowCount = rule.action === 'archive' ? await this.archiveAlerts(cutoff) : 0;
          break;
        case 'notification_logs':
          rowCount = rule.action === 'purge' ? await this.purgeNotificationLogs(cutoff) : 0;
          break;
        case 'refresh_tokens':
          rowCount = rule.action === 'purge' ? await this.purgeRefreshTokens(cutoff) : 0;
          break;
        default:
          logger.warn({ entity: rule.entity }, 'RetentionArchiver: entity not yet implemented');
      }
    } catch (err) {
      logger.error({ err, rule }, 'RetentionArchiver.applyPolicy failed');
      throw err;
    }

    const durationMs = Date.now() - start;

    await this.audit.record({
      actorId: null,
      action: `retention_${rule.action === 'archive' ? 'archived' : rule.action === 'purge' ? 'purged' : 'anonymized'}`,
      entity: rule.entity,
      entityId: 'batch',
      metadata: {
        rowCount,
        cutoff: cutoff.toISOString(),
        retentionDays: rule.retentionDays,
        isMedical: rule.isMedical,
      },
    });

    await this.updatePolicyRunStats(rule, rowCount, now);

    return { entity: rule.entity, action: rule.action, rowCount, cutoff, durationMs };
  }

  /**
   * Ghi `last_run_at` + `last_row_count` vào `data_retention_policies`.
   *
   * Bản TypeORM bọc `try/catch` + `logger.debug` vì row có thể chưa seed
   * (test/dev) — giữ nguyên hành vi "policy lỗi không làm fail cả run".
   */
  private async updatePolicyRunStats(
    rule: RetentionRule,
    rowCount: number,
    now: Date,
  ): Promise<void> {
    try {
      const nowIso = now.toISOString();
      await this.db
        .update(dataRetentionPolicies)
        .set({ lastRunAt: nowIso, lastRowCount: rowCount, updatedAt: nowIso })
        .where(
          and(
            eq(dataRetentionPolicies.entity, rule.entity),
            isNull(dataRetentionPolicies.deletedAt),
          ),
        );
    } catch (err) {
      logger.debug(
        { err, rule },
        'Update data_retention_policies last_run_at failed (row may not be seeded yet)',
      );
    }
  }

  /* ── Archive methods ──────────────────────────────────────────────────── */

  private archiveChatMessages(cutoff: Date): Promise<number> {
    return withTx((tx) =>
      archiveRows(tx, {
        cutoff,
        sourceTable: chatMessages,
        archiveTable: archiveChatMessages,
        sourceId: chatMessages.id,
        sourceCreatedAt: chatMessages.createdAt,
        sourceDeletedAt: chatMessages.deletedAt,
        archiveId: archiveChatMessages.originalId,
        archiveCreatedAt: archiveChatMessages.originalCreatedAt,
        columns: [
          [archiveChatMessages.originalId, chatMessages.id],
          [archiveChatMessages.originalCreatedAt, chatMessages.createdAt],
          [archiveChatMessages.threadId, chatMessages.threadId],
          [archiveChatMessages.senderId, chatMessages.senderId],
          [archiveChatMessages.senderRole, chatMessages.senderRole],
          [archiveChatMessages.body, chatMessages.body],
          [archiveChatMessages.clientMessageId, chatMessages.clientMessageId],
          [archiveChatMessages.readAt, chatMessages.readAt],
          [archiveChatMessages.ciphertext, chatMessages.ciphertext],
          [archiveChatMessages.nonce, chatMessages.nonce],
          [archiveChatMessages.senderPubkeyId, chatMessages.senderPubkeyId],
        ],
      }),
    );
  }

  private archiveChatThreads(cutoff: Date): Promise<number> {
    return withTx((tx) =>
      archiveRows(tx, {
        cutoff,
        sourceTable: chatThreads,
        archiveTable: archiveChatThreads,
        sourceId: chatThreads.id,
        sourceCreatedAt: chatThreads.createdAt,
        sourceDeletedAt: chatThreads.deletedAt,
        archiveId: archiveChatThreads.originalId,
        archiveCreatedAt: archiveChatThreads.originalCreatedAt,
        columns: [
          [archiveChatThreads.originalId, chatThreads.id],
          [archiveChatThreads.originalCreatedAt, chatThreads.createdAt],
          [archiveChatThreads.clientId, chatThreads.clientId],
          [archiveChatThreads.counselorId, chatThreads.counselorId],
          [archiveChatThreads.clientAlias, chatThreads.clientAlias],
          [archiveChatThreads.lastMessageAt, chatThreads.lastMessageAt],
          [archiveChatThreads.clientUnreadCount, chatThreads.clientUnreadCount],
          [archiveChatThreads.counselorUnreadCount, chatThreads.counselorUnreadCount],
          [archiveChatThreads.originalArchivedAt, chatThreads.archivedAt],
        ],
      }),
    );
  }

  private archiveConnectionRequests(cutoff: Date): Promise<number> {
    return withTx((tx) =>
      archiveRows(tx, {
        cutoff,
        sourceTable: connectionRequests,
        archiveTable: archiveConnectionRequests,
        sourceId: connectionRequests.id,
        sourceCreatedAt: connectionRequests.createdAt,
        sourceDeletedAt: connectionRequests.deletedAt,
        archiveId: archiveConnectionRequests.originalId,
        archiveCreatedAt: archiveConnectionRequests.originalCreatedAt,
        columns: [
          [archiveConnectionRequests.originalId, connectionRequests.id],
          [archiveConnectionRequests.originalCreatedAt, connectionRequests.createdAt],
          [archiveConnectionRequests.clientId, connectionRequests.clientId],
          [archiveConnectionRequests.counselorId, connectionRequests.counselorId],
          [archiveConnectionRequests.status, connectionRequests.status],
          [archiveConnectionRequests.message, connectionRequests.message],
          [archiveConnectionRequests.proposedAt, connectionRequests.proposedAt],
          [archiveConnectionRequests.respondedAt, connectionRequests.respondedAt],
          [archiveConnectionRequests.declineReason, connectionRequests.declineReason],
          [archiveConnectionRequests.sessionId, connectionRequests.sessionId],
          [archiveConnectionRequests.raceGroupId, connectionRequests.raceGroupId],
          [archiveConnectionRequests.raceExpiresAt, connectionRequests.raceExpiresAt],
          [archiveConnectionRequests.racePosition, connectionRequests.racePosition],
        ],
      }),
    );
  }

  private archiveTherapySessions(cutoff: Date): Promise<number> {
    return withTx((tx) =>
      archiveRows(tx, {
        cutoff,
        sourceTable: therapySessions,
        archiveTable: archiveTherapySessions,
        sourceId: therapySessions.id,
        sourceCreatedAt: therapySessions.createdAt,
        sourceDeletedAt: therapySessions.deletedAt,
        archiveId: archiveTherapySessions.originalId,
        archiveCreatedAt: archiveTherapySessions.originalCreatedAt,
        columns: [
          [archiveTherapySessions.originalId, therapySessions.id],
          [archiveTherapySessions.originalCreatedAt, therapySessions.createdAt],
          [archiveTherapySessions.clientId, therapySessions.clientId],
          [archiveTherapySessions.clientName, therapySessions.clientName],
          [archiveTherapySessions.counselorId, therapySessions.counselorId],
          [archiveTherapySessions.courseId, therapySessions.courseId],
          [archiveTherapySessions.sessionNumber, therapySessions.sessionNumber],
          [archiveTherapySessions.title, therapySessions.title],
          [archiveTherapySessions.scheduledAt, therapySessions.scheduledAt],
          [archiveTherapySessions.durationMin, therapySessions.durationMin],
          [archiveTherapySessions.status, therapySessions.status],
          [archiveTherapySessions.type, therapySessions.type],
          [archiveTherapySessions.videoUrl, therapySessions.videoUrl],
          [archiveTherapySessions.notes, therapySessions.notes],
          [archiveTherapySessions.recurringRuleId, therapySessions.recurringRuleId],
        ],
      }),
    );
  }

  private archiveAuditLogs(cutoff: Date): Promise<number> {
    return withTx((tx) =>
      archiveRows(tx, {
        cutoff,
        sourceTable: auditLogs,
        archiveTable: archiveAuditLogs,
        sourceId: auditLogs.id,
        sourceCreatedAt: auditLogs.createdAt,
        sourceDeletedAt: auditLogs.deletedAt,
        archiveId: archiveAuditLogs.originalId,
        archiveCreatedAt: archiveAuditLogs.originalCreatedAt,
        columns: [
          [archiveAuditLogs.originalId, auditLogs.id],
          [archiveAuditLogs.originalCreatedAt, auditLogs.createdAt],
          [archiveAuditLogs.actorId, auditLogs.actorId],
          [archiveAuditLogs.action, auditLogs.action],
          [archiveAuditLogs.entity, auditLogs.entity],
          [archiveAuditLogs.entityId, auditLogs.entityId],
          [archiveAuditLogs.metadata, auditLogs.metadata],
          [archiveAuditLogs.ipAddress, auditLogs.ipAddress],
          [archiveAuditLogs.userAgent, auditLogs.userAgent],
        ],
      }),
    );
  }

  private archiveAlerts(cutoff: Date): Promise<number> {
    return withTx((tx) =>
      archiveRows(tx, {
        cutoff,
        sourceTable: alerts,
        archiveTable: archiveAlerts,
        sourceId: alerts.id,
        sourceCreatedAt: alerts.createdAt,
        sourceDeletedAt: alerts.deletedAt,
        archiveId: archiveAlerts.originalId,
        archiveCreatedAt: archiveAlerts.originalCreatedAt,
        columns: [
          [archiveAlerts.originalId, alerts.id],
          [archiveAlerts.originalCreatedAt, alerts.createdAt],
          [archiveAlerts.clientId, alerts.clientId],
          [archiveAlerts.counselorId, alerts.counselorId],
          [archiveAlerts.severity, alerts.severity],
          [archiveAlerts.type, alerts.type],
          [archiveAlerts.title, alerts.title],
          [archiveAlerts.description, alerts.description],
          [archiveAlerts.triggeredAt, alerts.triggeredAt],
          [archiveAlerts.status, alerts.status],
          [archiveAlerts.assignedTo, alerts.assignedTo],
          [archiveAlerts.resolutionNotes, alerts.resolutionNotes],
          [archiveAlerts.resolvedAt, alerts.resolvedAt],
        ],
      }),
    );
  }

  /* ── Purge methods ────────────────────────────────────────────────────── */

  private purgeNotificationLogs(cutoff: Date): Promise<number> {
    return this.purgeBatch(notificationLogs, notificationLogs.createdAt, cutoff);
  }

  private purgeRefreshTokens(cutoff: Date): Promise<number> {
    return this.purgeBatch(refreshTokens, refreshTokens.createdAt, cutoff);
  }

  /**
   * Hard delete row quá hạn, trả về số row đã xoá.
   *
   * Driver `mssql` trả `IResult.rowsAffected: number[]` (mỗi statement 1 phần
   * tử) — khác TypeORM `DeleteResult.affected`. Không cần đếm trước bằng query
   * thứ hai.
   */
  private purgeBatch(
    table: AnyMsSqlTable,
    createdAt: AnyMsSqlColumn,
    cutoff: Date,
  ): Promise<number> {
    return withTx(async (tx) => {
      const result = await tx
        .delete(table)
        .where(sql`${createdAt} < ${cutoff.toISOString()}`)
        .execute();
      return rowsAffected(result);
    });
  }
}

/* ── Helpers ────────────────────────────────────────────────────────────── */

/** Cặp `[cột bảng archive, cột bảng gốc]`. */
type ColumnPair = readonly [archive: AnyMsSqlColumn, source: AnyMsSqlColumn];

interface ArchiveRowOptions {
  readonly cutoff: Date;
  readonly sourceTable: AnyMsSqlTable;
  readonly archiveTable: AnyMsSqlTable;
  readonly sourceId: AnyMsSqlColumn;
  readonly sourceCreatedAt: AnyMsSqlColumn;
  readonly sourceDeletedAt: AnyMsSqlColumn;
  readonly archiveId: AnyMsSqlColumn;
  readonly archiveCreatedAt: AnyMsSqlColumn;
  readonly columns: readonly ColumnPair[];
}

/**
 * Copy row quá hạn từ bảng gốc sang bảng archive, rồi xoá khỏi bảng gốc —
 * cả 2 trong **cùng 1 transaction** (do caller bọc `withTx`).
 *
 * Bản TypeORM trả `rowCount` = số row **đếm trước** khi insert (có thể lớn
 * hơn số row thực sự copy nếu row đã có trong archive từ lần chạy trước). Ta
 * giữ **đúng** hành vi đó để `last_row_count` không đổi nghĩa.
 *
 * `NOT EXISTS` khớp `(original_id, original_created_at)` giữ idempotent: cron
 * restart giữa chừng không sinh bản ghi trùng (PK composite của bảng archive
 * cũng chặn trùng — nhưng lỗi PK sẽ làm rollback cả transaction).
 */
async function archiveRows(tx: Db, opts: ArchiveRowOptions): Promise<number> {
  const cutoffIso = opts.cutoff.toISOString();
  const source = tableRef(opts.sourceTable);
  const archive = tableRef(opts.archiveTable);
  const arc = tableRef(opts.archiveTable, 'arc');

  // WHERE của bảng gốc: chưa soft-delete + đã quá hạn.
  const due = sql`${opts.sourceDeletedAt} is null and ${opts.sourceCreatedAt} < ${cutoffIso}`;

  // Row quá hạn chưa có bản ghi trong archive → copy.
  const notArchived = sql`not exists (
      select 1 from ${archive} as ${arc}
      where ${arc}.${sql.identifier(opts.archiveId.name)} = ${source}.${sql.identifier(opts.sourceId.name)}
        and ${arc}.${sql.identifier(opts.archiveCreatedAt.name)} = ${source}.${sql.identifier(opts.sourceCreatedAt.name)}
    )`;

  const rowCount = await countDueRows(tx, opts.sourceTable, due);
  if (rowCount === 0) return 0;

  const insertColumns = opts.columns
    .map(([target]) => sql.identifier(target.name))
    .join(', ');
  const selectColumns = opts.columns
    .map(([, origin]) => sql`${source}.${sql.identifier(origin.name)}`)
    .join(', ');

  // 1. INSERT … SELECT — chỉ copy row chưa có trong archive.
  await tx.execute(sql`
    insert into ${archive} (${sql.raw(insertColumns)})
    select ${sql.raw(selectColumns)}
    from ${source}
    where ${due} and ${notArchived}
  `);

  // 2. DELETE — chỉ xoá row đã có bản ghi tương ứng trong archive.
  const archived = sql`exists (
      select 1 from ${archive} as ${arc}
      where ${arc}.${sql.identifier(opts.archiveId.name)} = ${source}.${sql.identifier(opts.sourceId.name)}
        and ${arc}.${sql.identifier(opts.archiveCreatedAt.name)} = ${source}.${sql.identifier(opts.sourceCreatedAt.name)}
    )`;
  const deleteResult = await tx.execute(sql`
    delete from ${source}
    where ${due} and ${archived}
  `);

  logger.debug(
    {
      entity: describeTable(opts.sourceTable),
      rowCount,
      deleted: rowsAffected(deleteResult),
    },
    'RetentionArchiver.archiveBatch done',
  );
  return rowCount;
}

/**
 * `SELECT count(*)` — driver mssql trả `count(*)` kiểu `int` sau khi Drizzle
 * map, nhưng ép `Number()` để không phụ thuộc codec (raw SQL trả string).
 */
async function countDueRows(
  tx: Db,
  table: AnyMsSqlTable,
  where: SQL,
): Promise<number> {
  const rows = await tx.select({ n: count() }).from(table).where(where);
  return Number(rows[0]?.n ?? 0);
}

/**
 * Render 1 bảng Drizzle thành fragment SQL.
 *
 * `sql\`${table}\`` tự escape `[schema].[name]` — nhờ vậy schema prefix
 * `archive.` của bảng archive được sinh đúng mà không cần nối chuỗi.
 */
function tableRef(table: AnyMsSqlTable, alias?: string): SQLWrapper {
  return alias ? sql`${table} as ${sql.identifier(alias)}` : sql`${table}`;
}

/** Tên bảng đầy đủ (`archive.alerts`) để ghi log. */
function describeTable(table: AnyMsSqlTable): string {
  const schema = getTableSchema(table);
  const name = getTableName(table);
  return schema ? `${schema}.${name}` : name;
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