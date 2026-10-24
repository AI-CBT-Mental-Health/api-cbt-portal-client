/**
 * Luật domain cho chat giám sát (client ↔ supervisor).
 *
 * ## Vì sao tách file riêng
 *
 * `chatService.ts` đã dày (500+ dòng) và phụ thuộc DB. Các quy tắc ở đây
 * thuần túy — không đụng Drizzle — nên:
 *
 *  - Test được không cần DB (rule `common-testing.mdc` yêu cầu unit test).
 *  - Dùng lại được ở cả REST route và socket gateway mà không import vòng.
 *
 * ## Mô hình 3 phía
 *
 * `chat_threads` có `kind`:
 *
 * | kind        | client  | counselor    | supervisor |
 * | ----------- | ------- | ------------ | ---------- |
 * | `care`      | có      | có (bắt buộc)| không     |
 * | `supervision` | có    | không (NULL) | có         |
 *
 * Nhờ vậy `sender_role` của message có 3 giá trị khả dụng: `client`,
 * `counselor`, `supervisor` — khớp `CK_cm_sender_role`.
 */

/** Vai trò người gửi — khớp `CK_cm_sender_role`. */
export type ChatSenderRole = 'client' | 'counselor' | 'supervisor';

/** Phía nhận unread count — cột nào trong `chat_threads` bị tăng. */
export type UnreadBucket = 'client' | 'counselor' | 'supervisor';

/** Loại thread — khớp `CK_chat_threads_kind`. */
export type ChatThreadKind = 'care' | 'supervision';

/**
 * Thông tin thành viên của thread — chỉ 4 cột, đủ để áp dụng luật.
 *
 * Không dùng `ChatThreadRecord` của `chatService.ts` để tránh phụ thuộc vòng
 * (`chatService` import file này).
 */
export interface ThreadMembership {
  id: string;
  kind: ChatThreadKind;
  clientId: string;
  counselorId: string | null;
  supervisorId: string | null;
}

/**
 * Kiểm tra user có là thành viên của thread không.
 *
 * Trả `null` nếu OK, hoặc message lỗi tiếng Việt nếu không.
 *
 * Quy tắc:
 *  - Thread `care`: thành viên là `clientId` hoặc `counselorId`.
 *  - Thread `supervision`: thành viên là `clientId` hoặc `supervisorId`.
 *  - `supervisorId` / `counselorId` NULL nghĩa là phía đó không tồn tại —
 *    không ai ngoài `clientId` là thành viên.
 */
export function assertCanMessageInThread(
  thread: ThreadMembership,
  userId: string,
): string | null {
  const isClient = thread.clientId === userId;
  const isCounselor =
    thread.counselorId != null && thread.counselorId === userId;
  const isSupervisor =
    thread.supervisorId != null && thread.supervisorId === userId;

  if (isClient || isCounselor || isSupervisor) return null;

  return 'Bạn không phải thành viên của thread này';
}

/**
 * Suy vai trò người gửi từ 3 phía.
 *
 * `null` khi user không phải thành viên — caller phải gọi
 * `assertCanMessageInThread` trước, hoặc xử lý `null` như "không gửi được".
 */
export function resolveSenderRole(
  thread: ThreadMembership,
  userId: string,
): ChatSenderRole | null {
  if (thread.clientId === userId) return 'client';
  if (thread.counselorId != null && thread.counselorId === userId) return 'counselor';
  if (thread.supervisorId != null && thread.supervisorId === userId) {
    return 'supervisor';
  }
  return null;
}

/**
 * Phía NHẬN message — cột unread nào cần tăng.
 *
 * Người gửi không bao giờ tăng unread của chính mình. Trả `null` khi user
 * không phải thành viên.
 */
export function resolveUnreadBucket(
  thread: ThreadMembership,
  senderId: string,
): UnreadBucket | null {
  const role = resolveSenderRole(thread, senderId);
  if (role === null) return null;
  if (role === 'client') {
    // Thread chăm sóc → phía nhận là counselor; thread giám sát → supervisor.
    return thread.kind === 'supervision' ? 'supervisor' : 'counselor';
  }
  return 'client';
}

/**
 * Thread giám sát có hợp lệ không — cặp `clientId` + `supervisorId` phải khác
 * nhau, và thread chăm sóc phải có `counselorId`.
 *
 * Dùng khi tạo thread mới để chặn dữ liệu vô nghĩa ngay từ đầu.
 */
export function assertThreadShape(thread: {
  kind: ChatThreadKind;
  clientId: string;
  counselorId: string | null;
  supervisorId: string | null;
}): string | null {
  if (thread.clientId === thread.supervisorId) {
    return 'Không thể tạo thread giám sát với chính mình';
  }
  if (thread.kind === 'care' && !thread.counselorId) {
    return 'Thread chăm sóc bắt buộc có tham vấn viên';
  }
  if (thread.kind === 'supervision' && !thread.supervisorId) {
    return 'Thread giám sát bắt buộc có giám sát viên';
  }
  return null;
}
