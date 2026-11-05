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
export function assertCanMessageInThread(thread: ThreadMembership, userId: string): string | null {
  const isClient = thread.clientId === userId;
  const isCounselor = thread.counselorId != null && thread.counselorId === userId;
  const isSupervisor = thread.supervisorId != null && thread.supervisorId === userId;

  if (isClient || isCounselor || isSupervisor) return null;

  return 'Bạn không phải thành viên của thread này';
}

/**
 * Mức truy cập của user vào 1 thread.
 *
 * - `member`   — thành viên, được đọc + gửi tin + gọi.
 * - `observer` — supervisor/admin không phải thành viên: chỉ ĐỌC lịch sử để
 *   giám sát chất lượng trị liệu. Không gửi tin, không reset unread của
 *   thành viên thật (nếu không, bác sĩ sẽ thấy tin "đã đọc" dù chưa đọc).
 * - `null`     — không có quyền.
 */
export type ThreadAccess = 'member' | 'observer';

const OBSERVER_ROLES = new Set(['supervisor', 'admin']);

export function resolveThreadAccess(
  thread: ThreadMembership,
  userId: string,
  role: string | undefined,
): ThreadAccess | null {
  if (assertCanMessageInThread(thread, userId) === null) return 'member';
  if (role && OBSERVER_ROLES.has(role)) return 'observer';
  return null;
}

/**
 * Những người nhận cuộc gọi thoại khi `callerId` bấm gọi trong thread —
 * các thành viên còn lại. Rỗng nếu caller không phải thành viên.
 */
export function callPeersOf(thread: ThreadMembership, callerId: string): string[] {
  if (assertCanMessageInThread(thread, callerId) !== null) return [];
  const members = [thread.clientId, thread.counselorId, thread.supervisorId];
  return members.filter((id): id is string => id != null && id !== callerId);
}

/**
 * Suy vai trò người gửi từ 3 phía.
 *
 * `null` khi user không phải thành viên — caller phải gọi
 * `assertCanMessageInThread` trước, hoặc xử lý `null` như "không gửi được".
 */
export function resolveSenderRole(thread: ThreadMembership, userId: string): ChatSenderRole | null {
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
 * Phía NHẬN unread khi user ĐỌC thread — cột nào cần reset về 0.
 *
 * ## VÌ SAO KHÔNG DÙNG `resolveUnreadBucket`
 *
 * `resolveUnreadBucket(thread, senderId)` trả phía NHẬN của tin nhắn GỬI —
 * dùng sai trong `markRead` sẽ xoá nhầm counter. Lỗi cũ: supervisor đọc
 * thread giám sát → `resolveUnreadBucket` trả `'client'` → reset counter của
 * client, đồng thời `counselor_unread_count` không bao giờ về 0 → badge của
 * bác sĩ kẹt.
 *
 * ## QUY TẮC
 *
 * - client đọc → reset `client_unread_count`.
 * - counselor đọc → reset `counselor_unread_count`.
 * - supervisor đọc thread GIÁM SÁT → reset `counselor_unread_count`
 *   (cột dùng chung cho phía đối diện client trong thread giám sát).
 * - user không phải thành viên → `null` (không reset gì).
 */
export function resolveReadBucket(
  thread: ThreadMembership,
  readerId: string,
): UnreadBucket | null {
  if (thread.clientId === readerId) return 'client';
  if (thread.counselorId != null && thread.counselorId === readerId) return 'counselor';
  if (thread.supervisorId != null && thread.supervisorId === readerId) {
    // Thread giám sát: supervisor đọc phía "đối diện client" → cột counselor.
    // Thread chăm sóc: supervisor chỉ quan sát, không vào được nhánh này.
    return thread.kind === 'supervision' ? 'counselor' : null;
  }
  return null;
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
