/**
 * pino-http logger instance.
 *
 * Tach rieng de `app.ts` khong phai import truc tiep `logger.ts` (tranh
 * vong import khi test dung app ma khong moi database).
 */
import { logger } from '../logger/logger.js';

/**
 * Chi giu cac field HTTP can cho debug. KHONG giu `req.body` — no chua
 * mat khau + noi dung lam sang (PHI).
 */
export const pinoHttpLogger = logger;
