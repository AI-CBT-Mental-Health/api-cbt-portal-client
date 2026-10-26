/**
 * Phân loại alert: cảnh báo LÂM SÀNG vs. thông báo của luồng yêu cầu kết nối.
 *
 * ## Vì sao cần phân loại
 *
 * Mỗi lần một yêu cầu kết nối đổi trạng thái, BE ghi **2 bản ghi**: 1 dòng
 * `connection_requests` (nguồn sự thật) + 1 dòng `alerts` để đẩy thông báo cho
 * người liên quan. Dòng alert đó không phải cảnh báo an toàn — nó chỉ là bản
 * sao của một row đã có màn hình riêng (`/supervisor/queue`).
 *
 * Nếu triage đọc toàn bộ `alerts`, supervisor thấy cùng một yêu cầu ở 2 nơi
 * với 2 bộ nhãn khác nhau, và số đếm "cảnh báo chờ xử lý" bị thổi lên bởi
 * những việc không cần xử lý ở đó.
 *
 * ## Vì sao dùng danh sách trừ thay vì danh sách cộng
 *
 * Alert lâm sàng được sinh từ nhiều nguồn (crisis detector, TVV tạo tay, PHQ-9)
 * và sẽ còn nguồn mới. Liệt kê loại CẦN ẩn (do chính module này tạo, đã biết
 * hết) an toàn hơn: alert mới thuộc diện lâm sàng mặc định vẫn hiện, không bị
 * bỏ sót khỏi hàng đợi triage.
 */

/**
 * Loại alert là bản sao thông báo của luồng yêu cầu kết nối.
 *
 * Khớp chính xác các `type` được ghi bởi `connection-requests` module:
 * - `connection_request`  — client gửi yêu cầu (báo cho counselor).
 * - `connection_approved` / `connection_accepted` — yêu cầu được duyệt/nhận.
 * - `connection_suggested` / `connection_declined` — kết quả client nhận được.
 *
 * KHÔNG gồm `race_*`: `race_timeout_escalate` là việc supervisor phải xử lý
 * thật (race hết hạn, cần assign thủ công) nên phải nằm trong hàng đợi.
 */
export const CONNECTION_ALERT_TYPES = [
  'connection_request',
  'connection_approved',
  'connection_accepted',
  'connection_suggested',
  'connection_declined',
] as const;

/** Phạm vi đọc alert: `all` (mặc định) hoặc chỉ cảnh báo lâm sàng. */
export type AlertScope = 'all' | 'clinical';

/** Giá trị hợp lệ của query `?scope=` — dùng chung cho route list + stats. */
export const ALERT_SCOPES = ['all', 'clinical'] as const;

/**
 * Danh sách `type` cần loại trừ khỏi truy vấn theo scope.
 *
 * Trả mảng rỗng cho `all` (không thêm điều kiện) để `list`/`stats` giữ nguyên
 * hành vi cũ khi caller không quan tâm phân loại.
 */
export function excludedAlertTypes(scope: AlertScope = 'all'): readonly string[] {
  return scope === 'clinical' ? CONNECTION_ALERT_TYPES : [];
}

/** Alert này có phải bản sao thông báo của luồng yêu cầu kết nối không. */
export function isConnectionAlertType(type: string): boolean {
  return (CONNECTION_ALERT_TYPES as readonly string[]).includes(type);
}
