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
  Ban nhan email nay vi co tai khoan CBT Portal.<br/>
  Thay doi tuy chinh thong bao: <a href="{{actionUrl}}" style="color:#2563eb">Cai dat notification</a>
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

const TEMPLATES: Record<NotificationEvent, { subject: string; body: (ctx: NotificationContext) => string }> = {
  connection_request_new: {
    subject: 'Yeu cau ket noi moi tu {{actorName}}',
    body: (ctx) =>
      WRAPPER(
        'Yeu cau ket moi',
        `<p>Xin chao <strong>{{counselorName}}</strong>,</p>
        <p><strong>{{actorName}}</strong> vua gui yeu cau ket noi toi ban.</p>
        <p>Hay vao dashboard de xem chi tiet va phan hoi.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem yeu cau') : ''}`,
      ),
  },

  connection_accepted: {
    subject: '{{counselorName}} da chap nhan ket noi',
    body: (ctx) =>
      WRAPPER(
        'Chap nhan ket noi',
        `<p>Xin chao <strong>{{clientName}}</strong>,</p>
        <p>Chuc mung! Tham van vien <strong>{{counselorName}}</strong> da chap nhan yeu cau ket noi cua ban.</p>
        <p>Ban co the bat dau trao doi qua chat hoac hen lich buoi hop.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Mo cuoc tro chuyen') : ''}`,
      ),
  },

  connection_declined: {
    subject: 'Yeu cau ket noi chua duoc chap nhan',
    body: (ctx) =>
      WRAPPER(
        'Yeu cau chua duoc chap nhan',
        `<p>Xin chao <strong>{{clientName}}</strong>,</p>
        <p>Tham van vien <strong>{{counselorName}}</strong> hien khong the nhan yeu cau cua ban.</p>
        {{reason}}
        <p>Ban co the chon tham van vien khac trong danh sach xep hang.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem tham van vien khac') : ''}`,
      ),
  },

  race_lost: {
    subject: 'Yeu cau cua ban da duoc counselor khac nhan',
    body: (ctx) =>
      WRAPPER(
        'Cuoc dua da co nguoi thang',
        `<p>Xin chao <strong>{{counselorName}}</strong>,</p>
        <p>Co 1 counselor khac da nhan nhanh hon yeu cau cua <strong>{{clientName}}</strong>. Cam on ban da phan hoi kip thoi.</p>
        <p>Ban se nhan them yeu cau moi neu con client chua duoc gan.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Ve dashboard') : ''}`,
      ),
  },

  race_timeout_escalate: {
    subject: '[Can xu ly] Race timeout - {{clientName}} chua duoc gan',
    body: (ctx) =>
      WRAPPER(
        'Race qua thoi gian',
        `<p>Xin chao <strong>{{supervisorName}}</strong>,</p>
        <p>Yeu cau cua <strong>{{clientName}}</strong> da het 2h ma khong counselor nao accept.</p>
        <p>Vui long review va assign counselor, hoac cancel 3 request.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xu ly ngay') : ''}`,
      ),
  },

  session_proposed: {
    subject: 'Lich buoi hop da duoc de xuat - {{proposedAt}}',
    body: (ctx) =>
      WRAPPER(
        'De xuat lich buoi hop',
        `<p>Xin chao <strong>{{recipientName}}</strong>,</p>
        <p>Buoi hop <strong>{{sessionType}}</strong> da duoc de xuat vao <strong>{{proposedAt}}</strong>.</p>
        <p>Vui long xac nhan hoac de xuat lich khac.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem chi tiet') : ''}`,
      ),
  },

  session_confirmed: {
    subject: 'Buoi hop da xac nhan - {{proposedAt}}',
    body: (ctx) =>
      WRAPPER(
        'Buoi hop da xac nhan',
        `<p>Xin chao <strong>{{recipientName}}</strong>,</p>
        <p>Buoi hop <strong>{{sessionType}}</strong> da duoc ca hai ben xac nhan:</p>
        <p style="background:#f3f4f6;padding:16px;border-radius:6px;margin:16px 0">
          <strong>Thoi gian:</strong> {{proposedAt}}<br/>
          <strong>Tham van vien:</strong> {{counselorName}}<br/>
          <strong>Hinh thuc:</strong> {{format}}
        </p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem chi tiet') : ''}`,
      ),
  },

  session_reminder_1h: {
    subject: '[Nhac nho] Buoi hop sau 1 gio - {{proposedAt}}',
    body: (ctx) =>
      WRAPPER(
        'Buoi hop trong 1 gio nua',
        `<p>Xin chao <strong>{{recipientName}}</strong>,</p>
        <p>Buoi hop cua ban se bat dau luc <strong>{{proposedAt}}</strong> (khoang 1 gio nua).</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Mo session room') : ''}`,
      ),
  },

  session_reminder_15m: {
    subject: '[KHAN] Buoi hop sau 15 phut',
    body: (ctx) =>
      WRAPPER(
        'Buoi hop trong 15 phut',
        `<p style="color:#dc2626;font-weight:600">Buoi hop cua ban sap bat dau!</p>
        <p><strong>{{recipientName}}</strong>, buoi hop voi <strong>{{counterpartName}}</strong> se bat dau luc <strong>{{proposedAt}}</strong>.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Vao phong ngay') : ''}`,
      ),
  },

  chat_message_new: {
    subject: 'Tin nhan moi tu {{senderName}}',
    body: (ctx) =>
      WRAPPER(
        'Tin nhan moi',
        `<p>Xin chao <strong>{{recipientName}}</strong>,</p>
        <p>Ban co tin nhan moi tu <strong>{{senderName}}</strong> trong cuoc tro chuyen an danh.</p>
        <p style="background:#f3f4f6;padding:12px;border-radius:6px;color:#6b7280;font-style:italic">
          {{preview}}
        </p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xem tin nhan') : ''}`,
      ),
  },

  crisis_alert: {
    subject: '[KHAN CAP] Canh bao khu hoang - {{clientName}}',
    body: (ctx) =>
      WRAPPER(
        'Canh bao khu hoang',
        `<p style="color:#dc2626;font-size:18px;font-weight:600">Co canh bao khu hoang moi!</p>
        <p>He thong phat hien <strong>{{clientName}}</strong> co dau hieu tu sat / khu hoang nghiem trong.</p>
        <p>Hanh dong ngay: review alert, lien he client, kich hoat safety plan neu can.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Xu ly canh bao') : ''}`,
      ),
  },

  crypto_setup_required: {
    subject: 'Thiet lap ma hoa E2E cho chat',
    body: (ctx) =>
      WRAPPER(
        'Thiet lap ma hoa E2E',
        `<p>Xin chao <strong>{{counselorName}}</strong>,</p>
        <p>De chat voi benh nhan duoc ma hoa end-to-end, ban can thiet lap key encryption trong lan dang nhap dau tien.</p>
        <p>Quy trinh chi mat 2 phut, can 1 passphrase va 12 tu du phong.</p>
        ${ctx.actionUrl ? ACTION_BUTTON(ctx.actionUrl, 'Thiet lap ngay') : ''}`,
      ),
  },
};

/** Tra ve { subject, html } cho 1 event + context. */
export function renderEmail(event: NotificationEvent, ctx: NotificationContext): { subject: string; html: string } {
  const tpl = TEMPLATES[event];
  return {
    subject: render(tpl.subject, ctx),
    html: render(tpl.body(ctx), ctx),
  };
}
