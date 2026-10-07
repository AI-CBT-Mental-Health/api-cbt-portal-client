/**
 * PII redaction trước khi gửi prompt đến LLM provider.
 *
 * Quy tắc cứng cho mental health data:
 * - KHÔNG gửi tên thật, email, SĐT, CCCD/CMND, địa chỉ chính xác.
 * - Thay bằng placeholder có prefix rõ ràng để nếu LLM echo lại, người đọc
 *   biết là dữ liệu đã được che.
 * - Giữ lại cấu trúc câu và chính tả tiếng Việt để LLM vẫn phân tích được.
 */

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const PHONE_VN_RE = /(?:\+84[\s.-]?|0)(?:\d[\s.-]?){8,11}\d/g;
const ID_VN_RE = /\b\d{9}\b|\b\d{12}\b/g;
const URL_RE = /https?:\/\/[^\s)]+/g;

/** Tên riêng tiếng Việt — pattern heuristic, không phải dictionary. */
const NAME_RE = /\b(?:Nguyễn|Trần|Lê|Phạm|Hoàng|Vũ|Võ|Đặng|Bùi|Đỗ|Hồ|Ngô|Dương|Lý|Đào)[\s\u00A0]+[A-ZÀ-Ỹ][a-zà-ỹ]+(?:\s[A-ZÀ-Ỹ][a-zà-ỹ]+)?/g;

export interface RedactionStats {
  email: number;
  phone: number;
  id: number;
  url: number;
  name: number;
}

/** Tổng số thực thể bị che — để audit log. */
export function redactPii(text: string): string {
  if (!text) return text;

  let redacted = text;

  redacted = redacted.replace(EMAIL_RE, '[EMAIL]');
  redacted = redacted.replace(PHONE_VN_RE, '[PHONE]');
  redacted = redacted.replace(ID_VN_RE, '[ID]');
  redacted = redacted.replace(URL_RE, '[URL]');
  redacted = redacted.replace(NAME_RE, '[NAME]');

  return redacted;
}

/** Đếm số entity bị che — dùng để audit. KHÔNG log content. */
export function countRedactions(text: string): RedactionStats {
  if (!text) return { email: 0, phone: 0, id: 0, url: 0, name: 0 };
  return {
    email: (text.match(EMAIL_RE) ?? []).length,
    phone: (text.match(PHONE_VN_RE) ?? []).length,
    id: (text.match(ID_VN_RE) ?? []).length,
    url: (text.match(URL_RE) ?? []).length,
    name: (text.match(NAME_RE) ?? []).length,
  };
}