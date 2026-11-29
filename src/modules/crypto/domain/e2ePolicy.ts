/**
 * Chính sách gửi tin nhắn — quyết định plaintext có được phép hay không.
 *
 * ## Vì sao tách riêng
 *
 * Quy tắc "khi nào bắt buộc mã hoá" là **logic nghiệp vụ thuần tuý**, không
 * phụ thuộc DB, không phụ thuộc HTTP, không đọc env. Tách ra để:
 * - test được toàn bộ ma trận không cần DB;
 * - `chatSocket.ts` (nơi khác worker đang sửa) có thể gọi cùng một hàm.
 *
 * ## Quy tắc
 *
 * | kind         | senderHasKey | peerHasKey | kết quả                       |
 * | ------------ | ------------ | ---------- | ----------------------------- |
 * | `supervision`| bất kỳ       | bất kỳ     | cho phép plaintext            |
 * | `care`       | false        | false      | cho phép plaintext            |
 * | `care`       | true         | false      | cho phép plaintext            |
 * | `care`       | false        | true       | cho phép plaintext            |
 * | `care`       | true         | true       | **CẤM** plaintext, `ENCRYPTION_REQUIRED` |
 *
 * Nghĩa là: chỉ khi **cả hai** bên đã thiết lập khoá thì mới bắt buộc mã
 * hoá. Một bên chưa setup vẫn gửi được plaintext (tránh kẹt người dùng).
 *
 * Hàm này **không** tham chiếu `CHAT_ENCRYPTION_MODE` — chế độ mã hoá toàn
 * cục là quyết định của deployment, còn quy tắc trên là quyết định của nghiệp
 * vụ E2E (xem `e2ePolicy.ts`).
 */
import { ERROR_CODES, type ErrorCode } from '../../../core/errors/AppError.js';

export type SendPolicyKind = 'care' | 'supervision';

export interface SendPolicyInput {
  /** Loại thread — `care` (client <-> bác sĩ) hoặc `supervision`. */
  kind: SendPolicyKind;
  /** User đang gửi tin. */
  senderId: string;
  /** User nhận (client hoặc bác sĩ tương ứng với `kind`). */
  clientId: string;
  counselorId: string;
  /** Người gửi đã thiết lập E2E key chưa. */
  senderHasKey: boolean;
  /** Bên kia đã thiết lập E2E key chưa. */
  peerHasKey: boolean;
}

export interface SendPolicyResult {
  /** `true` = được gửi plaintext; `false` = phải mã hoá. */
  allowPlaintext: boolean;
  /** Lý do (tiếng Việt, dùng cho log / message cho người dùng). */
  reason: string;
  /** Mã lỗi khi plaintext bị chặn. */
  code?: ErrorCode;
}

/**
 * Đánh giá chính sách gửi tin cho 1 thread.
 *
 * @param input.kind Loại thread. Chỉ thread `care` mới bắt buộc mã hoá.
 * @param input.senderId User gửi — dùng để log/trace, không ảnh hưởng kết quả.
 */
export function evaluateSendPolicy(input: SendPolicyInput): SendPolicyResult {
  if (input.kind !== 'care') {
    return {
      allowPlaintext: true,
      reason: 'Luồng giám sát không yêu cầu mã hóa đầu cuối',
    };
  }

  if (input.senderHasKey && input.peerHasKey) {
    return {
      allowPlaintext: false,
      reason: 'Cả hai bên đã thiết lập khóa — tin nhắn phải được mã hóa',
      code: ERROR_CODES.ENCRYPTION_REQUIRED,
    };
  }

  return {
    allowPlaintext: true,
    reason: 'Hai bên chưa thiết lập đầy đủ khóa — cho phép tin nhắn chưa mã hóa',
  };
}
