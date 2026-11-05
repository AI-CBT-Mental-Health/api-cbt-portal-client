/**
 * Chính sách chọn người nhận wrap (multi-recipient E2E envelope).
 *
 * ## Vì sao tách riêng
 *
 * Luật "ai được quyền đọc nội dung mã hoá trong thread này" là **logic
 * nghiệp vụ thuần tuý** — không đụng DB, không đụng HTTP. Tách ra để:
 * - test được ma trận không cần DB;
 * - `chatMessageSend` (gateway) và `messageKeyService` (lưu trữ) dùng chung
 *   một nguồn sự thật.
 *
 * ## QUY TẮC
 *
 * 1. **Hai thành viên thread luôn được wrap** (client + bác sĩ, hoặc client +
 *    giám sát viên) — kể cả người gửi. Nhờ vậy cả 2 bên luôn đọc được lịch
 *    sử ngay cả sau khi reload (vault mở lại) mà không cần mã hoá lại.
 * 2. **Supervisor được phân công** (escrow) cũng được wrap:
 *    - tất cả supervisor ACTIVE liên kết với client (qua
 *      `supervisor_counselor` → supervisor của bác sĩ được phân công cho
 *      client);
 *    - với thread `care`: supervisor của bác sĩ đang trò chuyện (nếu có).
 * 3. **Admin KHÔNG BAO GIỜ** được wrap (không có quyền escrow).
 * 4. Danh sách người nhận bị **giới hạn** (`MAX_WRAP_RECIPIENTS`) — nhưng
 *    phần bị cắt LUÔN được trả về để caller log cảnh báo, không cắt âm
 *    thầm. 2 thành viên thread không bao giờ bị cắt.
 */

/** Số người nhận tối đa cho 1 envelope (2 thành viên + supervisor escrow). */
export const MAX_WRAP_RECIPIENTS = 5;

export interface WrapRecipientInput {
  /** Người gửi — luôn được wrap cho chính mình. */
  senderId: string;
  /** Thành viên còn lại của thread (bạn kia). `null` nếu thread chưa có. */
  peerUserId: string | null;
  /** Ứng viên supervisor đã được lọc role='supervisor' + status='active'. */
  supervisorIds: string[];
  /** Giới hạn tổng số người nhận. */
  maxRecipients?: number;
}

export interface WrapRecipientSelection {
  /** Danh sách user id cuối cùng được wrap (thứ tự ổn định). */
  recipientUserIds: string[];
  /** Supervisor bị cắt vì vượt giới hạn — caller PHẢI log cảnh báo. */
  droppedSupervisorIds: string[];
}

/**
 * Chọn danh sách người nhận wrap.
 *
 * Thứ tự ổn định: người gửi → bạn kia → supervisor theo id tăng dần ⇒
 * envelope giống nhau cho cùng 1 tập người nhận (dễ kiểm thử, dễ diff).
 */
export function selectWrapRecipients(input: WrapRecipientInput): WrapRecipientSelection {
  const limit = input.maxRecipients ?? MAX_WRAP_RECIPIENTS;

  const members: string[] = [input.senderId];
  if (input.peerUserId && input.peerUserId !== input.senderId) {
    members.push(input.peerUserId);
  }

  const supervisors = [...new Set(input.supervisorIds)]
    .filter((id) => id !== input.senderId && !members.includes(id))
    .sort((a, b) => a.localeCompare(b));

  const room = Math.max(0, limit - members.length);
  const kept = supervisors.slice(0, room);
  const dropped = supervisors.slice(room);

  return {
    recipientUserIds: [...members, ...kept],
    droppedSupervisorIds: dropped,
  };
}
