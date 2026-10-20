import pino, { type Logger } from 'pino';
import { env, isDevelopment, isProduction, isTest } from '../../config/env.js';

/**
 * PHI (Protected Health Information) KHONG BAO GIO duoc ghi vao application log.
 * Danh sach duoi day se bi redact thanh '[redacted]'.
 *
 * Luu y: KHONG duoc them ten field chua data cai nhat ma chua nam trong danh sach.
 */
const PHI_FIELDS = [
  'password',
  'passwordHash',
  'currentPassword',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'tokenHash',
  'authorization',
  'cookie',

  // Secrets and URLs (password/query-params leak if logged)
  'REDIS_URL',
  'REDIS_PASSWORD',
  'DATABASE_URL',
  'DB_PASSWORD',
  'SMTP_PASS',
  'CLOUDINARY_API_SECRET',
  'demoPassword',

  // Noi dung lam sang
  'notes',
  'answer',
  'answerText',
  'values',
  'responses',
  'content',
  'description',
  'summary',
  'thoughts',
  'automaticThoughts',
  'emotions',
  'consequences',
  'evidenceFor',
  'evidenceAgainst',
  'balancedThoughts',
  'hypothesis',
  'treatmentPlan',
  'resolutionNotes',
  'gradeFeedback',
  'clinicalNote',
  'sessionNotes',
  'fullName',
  'phone',
  'dateOfBirth',
  'address',
  'email',
];

const REDACTED = '[redacted]';

function buildLogger(): Logger {
  if (isTest) {
    // Test can log im lang de khong lam nhieu dot assertion.
    return pino({ level: 'silent' });
  }

  return pino({
    level: isDevelopment ? 'debug' : 'info',
    redact: {
      paths: PHI_FIELDS.map((field) => `${field}`).concat(
        // Lop redact cho req/res cua pino-http.
        `req.headers.authorization`,
        `req.headers.cookie`,
        `req.body.password`,
        `res.headers["set-cookie"]`,
      ),
      censor: REDACTED,
    },
    ...(isDevelopment
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
          },
        }
      : {}),
    base: isProduction ? undefined : { env: env.NODE_ENV },
    // Tranh ro o prod, nhanh o dev.
    formatters: {
      level: (label) => ({ level: label }),
    },
  });
}

export const logger: Logger = buildLogger();

/**
 * Ghi audit trail. KHONG phai application log — luu vao bang audit_logs
 * de danh cho muc doang kiem tra, dung chu KHONG cho phoi loi.
 */
export interface AuditEntry {
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export function logAudit(entry: AuditEntry): void {
  logger.info({ audit: entry }, `audit:${entry.action}`);
}

export default logger;
