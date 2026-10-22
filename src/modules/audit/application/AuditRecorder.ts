/**
 * Contract của audit trail — tầng trung gian giữa `AuditService` (TypeORM)
 * và `DrizzleAuditService` (Drizzle).
 *
 * ## Vì sao cần file này
 *
 * `AuditService` (TypeORM) được dùng bởi **20+ module**. Khi migrate dần
 * từng module sang Drizzle, sẽ xuất hiện tình huống: module đã migrate cần
 * ghi audit log, nhưng `AuditService` cũ vẫn cần `DataSource` (TypeORM).
 *
 * Nếu route đã migrate vẫn phải nhận `DataSource` chỉ để ghi audit → vi
 * phạm mục tiêu "module đã migrate không còn phụ thuộc TypeORM".
 *
 * Giải pháp: định nghĩa interface `AuditRecorder` ở đây. Cả 2
 * implementation đều thoả mãn:
 * - `AuditService` (TypeORM) — module CHƯA migrate (Pha 3–5).
 * - `DrizzleAuditService` — module ĐÃ migrate (Pha 2+).
 *
 * Pha 5 sẽ xoá `AuditService` (TypeORM) + `entities/AuditLog.ts`, chỉ giữ
 * lại `DrizzleAuditService`.
 */

/**
 * Input ghi audit log.
 *
 * QUY TẮC (bất biến, không được nới lỏng): chỉ ghi metadata kiểm soát,
 * **KHÔNG** lưu nội dung lâm sàng (clinical note, câu trả lời bệnh nhân,
 * nội dung phiếu bài tập). `metadata` phải là JSON-serializable.
 */
export interface AuditInput {
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string;
  /** CHI ghi metadata khong chua PHI. KHONG luu noi dung lam sang. */
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * Interface ghi audit trail.
 *
 * Chỉ có 1 method (`record`) vì đó là nhu cầu duy nhất của module đã
 * migrate. Module chưa migrate dùng thêm API đọc (`list`, `stats`) →
 * những API đó chỉ nằm trên `AuditService` (TypeORM).
 */
export interface AuditRecorder {
  record(input: AuditInput): Promise<void>;
}
