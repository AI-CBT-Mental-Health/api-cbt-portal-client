/**
 * @file emailChannel — SMTP email via nodemailer.
 *
 * SMTP_HOST/PORT/USER/PASS/FROM/FROM_NAME lay tu env (Zod-validated).
 * Gmail SMTP default nhung production nen doi sang SendGrid/Mailgun/SES.
 *
 * Quota monitoring: NotificationLog row co status='sent' cho phep query
 * sent/ngay. Neu > 400/ngay (80% Gmail 500/ngay) → canh bao.
 */

import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../../../config/env.js';
import { logger } from '../../../core/logger/logger.js';
import { renderEmail } from '../domain/emailTemplates.js';
import type { NotificationContext, NotificationEvent } from '../domain/eventMatrix.js';

let transporter: Transporter | null = null;

/** Khoi tao SMTP transporter. Idempotent. */
export function initEmailChannel(): Transporter {
  if (transporter) return transporter;

  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465, // true cho 465, false cho 587 STARTTLS
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
  });

  logger.info(
    { host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER },
    'Email channel: SMTP transporter ready',
  );
  return transporter;
}

export interface EmailResult {
  ok: boolean;
  messageId: string | null;
  error: string | null;
}

/**
 * Gui email 1 user. Tra ve ok + messageId (SMTP Message-ID) de luu log.
 *
 * `to` phai la email da duoc resolve (callers truyen vao, khong query o day
 * de tranh N+1 — userRepo lookup dien ra truoc khi dispatch).
 */
export async function sendEmail(
  event: NotificationEvent,
  ctx: NotificationContext,
  to: string,
): Promise<EmailResult> {
  if (!transporter) initEmailChannel();
  const t = transporter!;

  const { subject, html } = renderEmail(event, ctx);

  try {
    const info = await t.sendMail({
      from: `"${env.SMTP_FROM_NAME}" <${env.SMTP_FROM}>`,
      to,
      subject,
      html,
    });

    logger.info(
      { event, to, messageId: info.messageId, accepted: info.accepted, rejected: info.rejected },
      'Email sent',
    );

    return {
      ok: true,
      messageId: typeof info.messageId === 'string' ? info.messageId : null,
      error: null,
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    logger.error({ err, event, to }, 'Email send failed');
    return { ok: false, messageId: null, error };
  }
}

/** Test SMTP connection (optional, cho healthcheck). */
export async function verifyEmailTransport(): Promise<boolean> {
  if (!transporter) initEmailChannel();
  try {
    await transporter!.verify();
    return true;
  } catch (err) {
    logger.error({ err }, 'SMTP verify failed');
    return false;
  }
}
