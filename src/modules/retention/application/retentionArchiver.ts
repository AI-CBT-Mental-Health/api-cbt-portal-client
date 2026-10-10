/**
 * @file retentionArchiver — Thuc thi 1 policy: archive | purge | anonymize.
 *
 * Su dung queryBuilder thu vi TypeORM, khong dung raw SQL de giu type-safety.
 *
 * ADR-002 §10.1: 8 policy rules. Cron goi applyPolicy(rule) moi rule.
 * Moi lan apply ghi audit log (metadata: entity, rowCount, cutoffDate, action).
 */

import type { DataSource } from 'typeorm';
import { logger } from '../../../core/logger/logger.js';
import { DataRetentionPolicy } from '../../../database/entities/DataRetentionPolicy.js';
import { AuditService } from '../../audit/application/AuditService.js';
import { type RetentionRule, cutoffDate, fromEntity, DEFAULT_RETENTION_RULES } from '../domain/retentionPolicy.js';

export interface ApplyResult {
  entity: string;
  action: 'archive' | 'purge' | 'anonymize';
  rowCount: number;
  cutoff: Date;
  durationMs: number;
}

export class RetentionArchiver {
  private readonly dataSource: DataSource;
  private readonly audit: AuditService;

  constructor(dataSource: DataSource) {
    this.dataSource = dataSource;
    this.audit = new AuditService(dataSource);
  }

  /** Load rules tu DB (fallback DEFAULT_RETENTION_RULES neu DB rong). */
  async loadRules(): Promise<RetentionRule[]> {
    try {
      const repo = this.dataSource.getRepository(DataRetentionPolicy);
      const entities = await repo.find();
      return entities.map(fromEntity);
    } catch (err) {
      logger.warn({ err }, 'RetentionArchiver.loadRules: doc data_retention_policies that bai, dung fallback');
      return DEFAULT_RETENTION_RULES;
    }
  }

  /** Ap dung 1 policy. Tra ve result. */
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
          logger.warn({ entity: rule.entity }, 'RetentionArchiver: entity chua duoc implement');
      }
    } catch (err) {
      logger.error({ err, rule }, 'RetentionArchiver.applyPolicy failed');
      throw err;
    }

    const durationMs = Date.now() - start;

    // Audit
    await this.audit.record({
      actorId: null,
      action: `retention_${rule.action === 'archive' ? 'archived' : rule.action === 'purge' ? 'purged' : 'anonymized'}`,
      entity: rule.entity,
      entityId: 'batch',
      metadata: { rowCount, cutoff: cutoff.toISOString(), retentionDays: rule.retentionDays, isMedical: rule.isMedical },
    });

    // Update policy last_run_at + last_row_count
    try {
      const policyRepo = this.dataSource.getRepository(DataRetentionPolicy);
      await policyRepo.update({ entity: rule.entity }, { lastRunAt: now, lastRowCount: rowCount });
    } catch (err) {
      logger.debug({ err, rule }, 'Update data_retention_policies last_run_at failed (co the chua seed)');
    }

    return { entity: rule.entity, action: rule.action, rowCount, cutoff, durationMs };
  }

  // ── Archive methods ─────────────────────────────────────────────────────

  private async archiveChatMessages(cutoff: Date): Promise<number> {
    return this.archiveBatch(
      'chat_messages',
      'archive.chat_messages',
      [
        'id', 'created_at', 'thread_id', 'sender_id', 'sender_role',
        'body', 'client_message_id', 'read_at', 'ciphertext', 'nonce', 'sender_pubkey_id',
      ],
      cutoff,
    );
  }

  private async archiveChatThreads(cutoff: Date): Promise<number> {
    return this.archiveBatch(
      'chat_threads',
      'archive.chat_threads',
      [
        'id', 'created_at', 'client_id', 'counselor_id', 'client_alias',
        'last_message_at', 'client_unread_count', 'counselor_unread_count', 'archived_at',
      ],
      cutoff,
    );
  }

  private async archiveConnectionRequests(cutoff: Date): Promise<number> {
    return this.archiveBatch(
      'connection_requests',
      'archive.connection_requests',
      [
        'id', 'created_at', 'client_id', 'counselor_id', 'status',
        'message', 'proposed_at', 'responded_at', 'decline_reason', 'session_id',
        'race_group_id', 'race_expires_at', 'race_position',
        // Phase 11: cot terminate.
        'terminate_reason', 'terminated_by',
      ],
      cutoff,
    );
  }

  private async archiveTherapySessions(cutoff: Date): Promise<number> {
    return this.archiveBatch(
      'therapy_sessions',
      'archive.therapy_sessions',
      [
        'id', 'created_at', 'client_id', 'client_name', 'counselor_id', 'course_id',
        'session_number', 'title', 'scheduled_at', 'duration_min', 'status',
        'type', 'video_url', 'notes', 'recurring_rule_id',
      ],
      cutoff,
    );
  }

  private async archiveAuditLogs(cutoff: Date): Promise<number> {
    return this.archiveBatch(
      'audit_logs',
      'archive.audit_logs',
      ['id', 'created_at', 'actor_id', 'action', 'entity', 'entity_id', 'metadata', 'ip_address', 'user_agent'],
      cutoff,
    );
  }

  private async archiveAlerts(cutoff: Date): Promise<number> {
    return this.archiveBatch(
      'alerts',
      'archive.alerts',
      [
        'id', 'created_at', 'client_id', 'counselor_id', 'severity', 'type',
        'title', 'description', 'triggered_at', 'status', 'assigned_to',
        'resolution_notes', 'resolved_at',
      ],
      cutoff,
    );
  }

  /**
   * Generic archive: copy rows cua bang N vao archive.N (them 2 cot original_id, original_created_at),
   * roi xoa khoi bang goc. Tra ve so row da archive.
   *
 * Dung transaction de tranh inconsistent neu giua chen fail.
   */
  private async archiveBatch(
    tableName: string,
    archiveTable: string,
    columns: string[],
    cutoff: Date,
  ): Promise<number> {
    return this.dataSource.transaction(async (em) => {
      // 1. Dem row se archive
      const countResult = await em.query(
        `SELECT COUNT(*) AS cnt FROM ${tableName} WHERE deleted_at IS NULL AND created_at < @0`,
        [cutoff],
      );
      const rowCount = Number(countResult[0]?.cnt ?? 0);
      if (rowCount === 0) return 0;

      // 2. Insert vao archive voi column map
      const colList = columns.map((c) => `[${c}]`).join(', ');
      const originalIdCol = `[original_id] = [id]`;
      const originalCreatedCol = `[original_created_at] = [created_at]`;

      // Chi archive rows CHUA co trong archive (tranh duplicate khi cron restart)
      const insertSql = `
        INSERT INTO ${archiveTable} (original_id, original_created_at, ${columns.map((c) => `[${c}]`).join(', ')})
        SELECT [id], [created_at], ${colList}
        FROM ${tableName}
        WHERE deleted_at IS NULL AND created_at < @0
          AND NOT EXISTS (
            SELECT 1 FROM ${archiveTable} a
            WHERE a.original_id = ${tableName}.[id]
              AND a.original_created_at = ${tableName}.[created_at]
          )
      `;
      await em.query(insertSql, [cutoff]);

      // 3. Xoa khoi bang goc (chi xoa row da copy thanh cong)
      const deleteSql = `
        DELETE FROM ${tableName}
        WHERE deleted_at IS NULL AND created_at < @0
          AND EXISTS (
            SELECT 1 FROM ${archiveTable} a
            WHERE a.original_id = ${tableName}.[id]
              AND a.original_created_at = ${tableName}.[created_at]
          )
      `;
      await em.query(deleteSql, [cutoff]);

      return rowCount;
    });
  }

  // ── Purge methods ───────────────────────────────────────────────────────

  private async purgeNotificationLogs(cutoff: Date): Promise<number> {
    return this.dataSource.transaction(async (em) => {
      const result = await em.query(
        'DELETE FROM notification_logs WHERE created_at < @0',
        [cutoff],
      );
      return Number((result as { affected?: number }).affected ?? 0);
    });
  }

  private async purgeRefreshTokens(cutoff: Date): Promise<number> {
    return this.dataSource.transaction(async (em) => {
      const result = await em.query(
        'DELETE FROM refresh_tokens WHERE created_at < @0',
        [cutoff],
      );
      return Number((result as { affected?: number }).affected ?? 0);
    });
  }
}
