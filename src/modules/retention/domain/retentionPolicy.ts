/**
 * @file retentionPolicy — Config mapping entity → retention rule.
 *
 * ADR-002 §10.1 (Phase 10): 8 policy rows.
 * - archive: move to schema `archive` (giữ lại cho audit y tế).
 * - purge: hard delete (notification logs, refresh tokens).
 * - anonymize: redact PII (user profiles sau deactivate).
 *
 * Cron `retentionCron` đọc bảng `data_retention_policies` lúc 02:00 mỗi ngày.
 * Code này define fallback hard-coded nếu DB chưa seed (test/dev).
 *
 * ## Pha 4 — không còn phụ thuộc entity TypeORM
 *
 * Bản cũ `fromEntity(p: DataRetentionPolicy)` cần entity `AppBaseEntity`, tức là
 * import `typeorm` chỉ để đọc 1 row. Nay dùng `fromRow(p)` nhận row Drizzle:
 * cột thời gian là **chuỗi ISO** (`datetime2` với `mode: 'string'`), còn `bit`
 * đã map thành `boolean` nên không cần ép `Number(p.isMedical)`.
 */
import type { dataRetentionPolicies } from '../../../database/drizzle/schema.js';

/** Row `data_retention_policies` đọc từ DB (cột thời gian là chuỗi ISO). */
export type DataRetentionPolicyRow = typeof dataRetentionPolicies.$inferSelect;

export interface RetentionRule {
  entity: string;
  retentionDays: number;
  action: 'archive' | 'purge' | 'anonymize';
  cutoffColumn: string;
  isMedical: boolean;
  /** Map entity → bảng archive (chỉ dùng khi action='archive'). */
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

/** Hard-coded fallback (test/dev). Production: load từ DB. */
export const DEFAULT_RETENTION_RULES: RetentionRule[] = [
  // 7 năm = 2555 ngày (chat messages, therapy sessions, connection requests, chat threads)
  { entity: 'chat_messages',      retentionDays: 2555, action: 'archive',   cutoffColumn: 'created_at', isMedical: true,  archiveTable: 'archive.chat_messages' },
  { entity: 'chat_threads',       retentionDays: 2555, action: 'archive',   cutoffColumn: 'created_at', isMedical: true,  archiveTable: 'archive.chat_threads' },
  { entity: 'connection_requests',retentionDays: 2555, action: 'archive',   cutoffColumn: 'created_at', isMedical: true,  archiveTable: 'archive.connection_requests' },
  { entity: 'therapy_sessions',   retentionDays: 2555, action: 'archive',   cutoffColumn: 'created_at', isMedical: true,  archiveTable: 'archive.therapy_sessions' },
  // 10 năm = 3650 ngày (audit logs)
  { entity: 'audit_logs',         retentionDays: 3650, action: 'archive',   cutoffColumn: 'created_at', isMedical: true,  archiveTable: 'archive.audit_logs' },
  // 3 năm = 1095 ngày (alerts resolved)
  { entity: 'alerts',             retentionDays: 1095, action: 'archive',   cutoffColumn: 'created_at', isMedical: false, archiveTable: 'archive.alerts' },
  // 1 năm = 365 ngày (notification logs)
  { entity: 'notification_logs',  retentionDays: 365,  action: 'purge',     cutoffColumn: 'created_at', isMedical: false, archiveTable: null },
  // 30 ngày (refresh tokens)
  { entity: 'refresh_tokens',     retentionDays: 30,   action: 'purge',     cutoffColumn: 'created_at', isMedical: false, archiveTable: null },
];

/**
 * Chuyển 1 row `data_retention_policies` (từ DB) → `RetentionRule`.
 *
 * `action` trong DB là `nvarchar(16)` có `CHECK IN ('archive','purge','anonymize')`
 * nên ép union type ở đây; `isMedical` là `bit` → Drizzle map `boolean`.
 */
export function fromRow(p: DataRetentionPolicyRow): RetentionRule {
  const action = p.action as RetentionRule['action'];
  return {
    entity: p.entity,
    retentionDays: p.retentionDays,
    action,
    cutoffColumn: p.cutoffColumn,
    isMedical: p.isMedical,
    archiveTable: action === 'archive' ? ARCHIVE_TABLES[p.entity] ?? null : null,
  };
}

/**
 * Tính cutoff date: now() - retentionDays.
 * Sử dụng để so sánh với cutoffColumn của mỗi row.
 */
export function cutoffDate(retentionDays: number, now: Date = new Date()): Date {
  return new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
}