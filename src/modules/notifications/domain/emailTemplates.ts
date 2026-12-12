/**
 * @file emailTemplates — Inline HTML templates (vi) cho 12 events.
 *
 * Tu PLAN-002 §3.5: HTML inline, khong dung mjml/react-email o MVP.
 * Tat ca template Viet, nhan actionUrl o footer (button "Mo app").
 *
 * Quy uoc placeholder: {{varName}}. Render qua simple string replace —
 * tranh XSS bang escape HTML trong data truoc khi replace.
 */

import type { NotificationContext, NotificationEvent } from './eventMatrix.js';

/** HTML-escape nhanh de tranh XSS qua user data. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Render 1 template string, replace {{key}} bang gia tri trong data.
 * Neu key khong co trong data, giu nguyen {{key}} (de biet thieu).
 */
function render(tpl: string, ctx: NotificationContext): string {
  const replaced = tpl.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    const raw = ctx.data[key];
    if (raw == null) return `{{${key}}}`;
    return escapeHtml(String(raw));
  });
  return replaced;
}

const ACTION_BUTTON = (url: string, label: string): string =>
  `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="background:#2563eb;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block">${label}</a></p>`;

const FOOTER = `
<p style="color:#9ca3af;font-size:12px;margin-top:32px;border-top:1px solid #e5e7eb;padding-top:16px">
  Bạn nhận email này vì có tài khoản MIND.<br/>
  Thay đổi tùy chỉnh thông báo: <a href="{{actionUrl}}" style="color:#2563eb">Cài đặt thông báo</a>
</p>`;

const WRAPPER = (title: string, body: string): string => `
<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f9fafb;padding:24px;color:#111827">
<div style="max-width:560px;margin:0 auto;background:#fff;padding:32px;border-radius:8px;border:1px solid #e5e7eb">
  <h1 style="color:#2563eb;margin:0 0 16px;font-size:20px">${title}</h1>
  ${body}
  ${FOOTER}
</div>
</body></html>`;

// ─── Per-event templates ──────────────────────────────────────────────────

const TEMPLATES: Record<
  NotificationEvent,
  { subject: string; body: (ctx: NotificationContext) => string }
> = {
  exercise_submitted: {
    subject: 'Thân chủ vừa nộp hoặc cập nhật bài tập',
    body: (ctx) =>
      WRAPPER(
        'Bài tập vừa được nộp',
        `<p>Thân chủ vừa nộp bài hoặc gửi bản thay thế. Mở bài nộp để xem nội dung và phản hồi.</p>${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem bài nộp') : ''}`,
      ),
  },
  exercise_assigned: {
    subject: 'Bạn có bài tập mới',
    body: (ctx) =>
      WRAPPER(
        'Bài tập mới',
        `<p>Tham vấn viên vừa giao bài tập. Mở ứng dụng để đọc hướng dẫn và tài liệu.</p>${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Mở bài tập') : ''}`,
      ),
  },
  exercise_updated: {
    subject: 'Bài tập của bạn vừa được cập nhật',
    body: (ctx) =>
      WRAPPER(
        'Bài tập được cập nhật',
        `<p>Tham vấn viên vừa cập nhật bài tập của bạn. Mở ứng dụng để xem nội dung và hạn nộp mới nhất.</p>${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Mở bài tập') : ''}`,
      ),
  },
  exercise_deleted: {
    subject: 'Bài tập của bạn đã được huỷ',
    body: (ctx) =>
      WRAPPER(
        'Bài tập đã được huỷ',
        `<p>Tham vấn viên vừa huỷ một bài tập của bạn. Bài nộp cũ (nếu có) vẫn được giữ trong lịch sử.</p>${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem bài tập') : ''}`,
      ),
  },
  exercise_due_soon: {
    subject: 'Bài tập sắp đến hạn nộp',
    body: (ctx) =>
      WRAPPER(
        'Nhắc hạn nộp bài tập',
        `<p>Bạn có bài tập chưa nộp sẽ đến hạn trong 24 giờ tới.</p>${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Mở bài tập') : ''}`,
      ),
  },
  exercise_revision_requested: {
    subject: 'Tham vấn viên yêu cầu bạn nộp lại bài tập',
    body: (ctx) =>
      WRAPPER(
        'Cần nộp lại bài tập',
        `<p>Tham vấn viên đã xem bài làm và đề nghị bạn chỉnh sửa rồi nộp lại. Bài nộp trước vẫn được giữ trong lịch sử.</p>
        <p style="background:#f3f4f6;padding:12px;border-radius:6px;margin:16px 0"><strong>Lý do:</strong> {{reason}}</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Mở bài tập để nộp lại') : ''}`,
      ),
  },
  curriculum_invited: {
    subject: 'Lời mời tham gia chương trình điều trị',
    body: (ctx) =>
      WRAPPER(
        'Lời mời tham gia chương trình',
        `<p>Tham vấn viên mời bạn tham gia chương trình điều trị.</p>${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem lời mời') : ''}`,
      ),
  },
  session_invited: {
    subject: 'Tham vấn viên mời bạn vào buổi trị liệu',
    body: (ctx) =>
      WRAPPER(
        'Lời mời vào phòng phiên',
        `<p>Tham vấn viên đang mời bạn vào buổi trị liệu.</p>${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Vào phòng phiên') : ''}`,
      ),
  },
  curriculum_updated: {
    subject: 'Chương trình của bạn vừa được cập nhật',
    body: (ctx) =>
      WRAPPER(
        'Cập nhật chương trình',
        `<p>Tham vấn viên vừa cập nhật nội dung hoặc học liệu của chương trình bạn đang theo học.</p>${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem nội dung') : ''}`,
      ),
  },
  enrollment_cancelled: {
    subject: 'Chương trình điều trị đã được hủy',
    body: () => WRAPPER('Chương trình đã hủy', '<p>Mở ứng dụng để xem thông tin.</p>'),
  },
  connection_request_new: {
    subject: 'Yêu cầu kết nối mới từ {{actorName}}',
    body: (ctx) =>
      WRAPPER(
        'Yêu cầu kết nối mới',
        `<p>Xin chào <strong>{{counselorName}}</strong>,</p>
        <p><strong>{{actorName}}</strong> vừa gửi yêu cầu kết nối tới bạn.</p>
        <p>Hãy vào trang tổng quan để xem chi tiết và phản hồi.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem yêu cầu') : ''}`,
      ),
  },

  connection_accepted: {
    subject: '{{counselorName}} đã chấp nhận kết nối',
    body: (ctx) =>
      WRAPPER(
        'Chấp nhận kết nối',
        `<p>Xin chào <strong>{{clientName}}</strong>,</p>
        <p>Chúc mừng! Tham vấn viên <strong>{{counselorName}}</strong> đã chấp nhận yêu cầu kết nối của bạn.</p>
        <p>Bạn có thể bắt đầu trao đổi qua tin nhắn hoặc đặt lịch hẹn.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Mở cuộc trò chuyện') : ''}`,
      ),
  },

  connection_declined: {
    subject: 'Yêu cầu kết nối chưa được chấp nhận',
    body: (ctx) =>
      WRAPPER(
        'Yêu cầu chưa được chấp nhận',
        `<p>Xin chào <strong>{{clientName}}</strong>,</p>
        <p>Tham vấn viên <strong>{{counselorName}}</strong> hiện không thể nhận yêu cầu của bạn.</p>
        {{reason}}
        <p>Bạn có thể chọn tham vấn viên khác trong danh sách gợi ý.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem tham vấn viên khác') : ''}`,
      ),
  },

  session_proposed: {
    subject: 'Lịch hẹn đã được đề xuất - {{proposedAt}}',
    body: (ctx) =>
      WRAPPER(
        'Đề xuất lịch hẹn',
        `<p>Xin chào <strong>{{recipientName}}</strong>,</p>
        <p>Buổi hẹn <strong>{{sessionType}}</strong> đã được đề xuất vào <strong>{{proposedAt}}</strong>.</p>
        <p>Vui lòng xác nhận hoặc đề xuất lịch khác.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem chi tiết') : ''}`,
      ),
  },

  session_cancelled: {
    subject: 'Lịch hẹn đã bị hủy',
    body: (ctx) =>
      WRAPPER(
        'Lịch hẹn đã bị hủy',
        `<p>Lịch hẹn buổi {{sessionNumber}} lúc {{scheduledAt}} đã bị hủy.</p><p>Lý do: {{reason}}</p>${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem lịch hẹn') : ''}`,
      ),
  },
  session_confirmed: {
    subject: 'Buổi hẹn đã xác nhận - {{proposedAt}}',
    body: (ctx) =>
      WRAPPER(
        'Buổi hẹn đã xác nhận',
        `<p>Xin chào <strong>{{recipientName}}</strong>,</p>
        <p>Buổi hẹn <strong>{{sessionType}}</strong> đã được cả hai bên xác nhận:</p>
        <p style="background:#f3f4f6;padding:16px;border-radius:6px;margin:16px 0">
          <strong>Thời gian:</strong> {{proposedAt}}<br/>
          <strong>Tham vấn viên:</strong> {{counselorName}}<br/>
          <strong>Hình thức:</strong> {{format}}
        </p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem chi tiết') : ''}`,
      ),
  },

  session_reminder_1h: {
    subject: '[Nhắc nhở] Buổi hẹn sau 1 giờ - {{proposedAt}}',
    body: (ctx) =>
      WRAPPER(
        'Buổi hẹn trong 1 giờ nữa',
        `<p>Xin chào <strong>{{recipientName}}</strong>,</p>
        <p>Buổi hẹn của bạn sẽ bắt đầu lúc <strong>{{proposedAt}}</strong> (khoảng 1 giờ nữa).</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Mở phòng tham vấn') : ''}`,
      ),
  },

  session_reminder_15m: {
    subject: '[Sắp bắt đầu] Buổi hẹn sau 15 phút',
    body: (ctx) =>
      WRAPPER(
        'Buổi hẹn trong 15 phút',
        `<p style="color:#dc2626;font-weight:600">Buổi hẹn của bạn sắp bắt đầu!</p>
        <p><strong>{{recipientName}}</strong>, buổi hẹn với <strong>{{counterpartName}}</strong> sẽ bắt đầu lúc <strong>{{proposedAt}}</strong>.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Vào phòng ngay') : ''}`,
      ),
  },

  chat_message_new: {
    subject: 'Tin nhắn mới từ {{senderName}}',
    body: (ctx) =>
      WRAPPER(
        'Tin nhắn mới',
        `<p>Xin chào <strong>{{recipientName}}</strong>,</p>
        <p>Bạn có tin nhắn mới từ <strong>{{senderName}}</strong> trong cuộc trò chuyện ẩn danh.</p>
        <p style="background:#f3f4f6;padding:12px;border-radius:6px;color:#6b7280;font-style:italic">
          {{preview}}
        </p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem tin nhắn') : ''}`,
      ),
  },

  crisis_alert: {
    subject: '[KHẨN CẤP] Cảnh báo khủng hoảng - {{clientName}}',
    body: (ctx) =>
      WRAPPER(
        'Cảnh báo khủng hoảng',
        `<p style="color:#dc2626;font-size:18px;font-weight:600">Có cảnh báo khủng hoảng mới!</p>
        <p>Hệ thống phát hiện <strong>{{clientName}}</strong> có dấu hiệu tự sát / khủng hoảng nghiêm trọng.</p>
        <p>Hành động ngay: xác minh cảnh báo, liên hệ thân chủ, kích hoạt kế hoạch an toàn nếu cần.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xử lý cảnh báo') : ''}`,
      ),
  },

  crypto_setup_required: {
    subject: 'Thiết lập mã hóa đầu cuối cho tin nhắn',
    body: (ctx) =>
      WRAPPER(
        'Thiết lập mã hóa đầu cuối',
        `<p>Xin chào <strong>{{counselorName}}</strong>,</p>
        <p>Để trao đổi với thân chủ qua tin nhắn mã hóa đầu cuối, bạn cần thiết lập khóa mã hóa trong lần đăng nhập đầu tiên.</p>
        <p>Quy trình chỉ mất 2 phút, cần một cụm mật khẩu và 12 từ dự phòng.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Thiết lập ngay') : ''}`,
      ),
  },
};

/** Tra ve { subject, html } cho 1 event + context. */
export function renderEmail(
  event: NotificationEvent,
  ctx: NotificationContext,
): { subject: string; html: string } {
  const tpl = TEMPLATES[event];
  return {
    subject: render(tpl.subject, ctx),
    html: render(tpl.body(ctx), ctx),
  };
}
