/**
 * @file retentionPolicy — Config mapping entity → retention rule.
 *
 * ADR-002 §10.1 (Phase 10): 8 policy rows.
 * - archive: move to schema `archive` (giữ lại cho audit y tế).
 * - purge: hard delete (notification logs, refresh tokens).
 * - anonymize: redact PII (user profiles sau deactivate).
 *
 * Cron `retentionCron` doc bang `data_retention_policies` luc 02:00 moi ngay.
 * Code nay define fallback hard-coded neu DB chua seed (test/dev).
 */
import type { DataRetentionPolicy } from '../../../database/entities/DataRetentionPolicy.js';

export interface RetentionRule {
  entity: string;
  retentionDays: number;
  action: 'archive' | 'purge' | 'anonymize';
  cutoffColumn: string;
  isMedical: boolean;
  /** Map entity → table archive (chi dung khi action='archive'). */
  archiveTable: string | null;
}

/** Map entity → archive table. */
const ARCHIVE_TABLES: Record<string, string> = {
  chat_messages: 'archive.chat_messages',
  chat_threads: 'archive.chat_threads',
  connection_requests: 'archive.connection_requests',
  therapy_sessions: 'archive.therapy_sessions',
  audit_logs: 'archive.audit_logs',
  alerts: 'archive.alerts',
  notification_logs: 'archive.notification_logs',
  refresh_tokens: 'archive.refresh_tokens',
};

/** Hard-coded fallback (test/dev). Production: load tu DB. */
export const DEFAULT_RETENTION_RULES: RetentionRule[] = [
  // 7 năm = 2555 ngay (chat messages, therapy sessions, connection requests, chat threads)
  { entity: 'chat_messages',      retentionDays: 2555, action: 'archive',   cutoffColumn: 'created_at', isMedical: true,  archiveTable: 'archive.chat_messages' },
  { entity: 'chat_threads',       retentionDays: 2555, action: 'archive',   cutoffColumn: 'created_at', isMedical: true,  archiveTable: 'archive.chat_threads' },
  { entity: 'connection_requests',retentionDays: 2555, action: 'archive',   cutoffColumn: 'created_at', isMedical: true,  archiveTable: 'archive.connection_requests' },
  { entity: 'therapy_sessions',   retentionDays: 2555, action: 'archive',   cutoffColumn: 'created_at', isMedical: true,  archiveTable: 'archive.therapy_sessions' },
  // 10 năm = 3650 ngay (audit logs)
  { entity: 'audit_logs',         retentionDays: 3650, action: 'archive',   cutoffColumn: 'created_at', isMedical: true,  archiveTable: 'archive.audit_logs' },
  // 3 năm = 1095 ngay (alerts resolved)
  { entity: 'alerts',             retentionDays: 1095, action: 'archive',   cutoffColumn: 'created_at', isMedical: false, archiveTable: 'archive.alerts' },
  // 1 năm = 365 ngay (notification logs)
  { entity: 'notification_logs',  retentionDays: 365,  action: 'purge',     cutoffColumn: 'created_at', isMedical: false, archiveTable: null },
  // 30 ngay (refresh tokens)
  { entity: 'refresh_tokens',     retentionDays: 30,   action: 'purge',     cutoffColumn: 'created_at', isMedical: false, archiveTable: null },
];

/** Chuyen 1 DataRetentionPolicy row (tu DB) → RetentionRule. */
export function fromEntity(p: DataRetentionPolicy): RetentionRule {
  return {
    entity: p.entity,
    retentionDays: p.retentionDays,
    action: p.action,
    cutoffColumn: p.cutoffColumn,
    isMedical: p.isMedical,
    archiveTable: p.action === 'archive' ? ARCHIVE_TABLES[p.entity] ?? null : null,
  };
}

/**
 * Tinh cutoff date: now() - retentionDays.
 * Su dung de so sanh voi cutoffColumn cua moi row.
 */
export function cutoffDate(retentionDays: number, now: Date = new Date()): Date {
  return new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
}
