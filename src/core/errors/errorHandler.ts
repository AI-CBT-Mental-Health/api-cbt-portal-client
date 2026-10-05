import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError, ERROR_CODES, type ErrorCode } from '../errors/AppError.js';
import { logger } from '../logger/logger.js';
import { isProduction } from '../../config/env.js';

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
    stack?: string;
  };
}

function isZodError(error: unknown): error is ZodError {
  return error instanceof ZodError;
}

/** Chuyen loi Zod thanh danh sach field -> message de frontend hien thi. */
function formatZodIssues(error: ZodError): Array<{ field: string; message: string }> {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
}

/** 404 handler — dang ky sau tat ca route. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(
    new AppError(
      ERROR_CODES.NOT_FOUND,
      `Khong tim thay endpoint ${req.method} ${req.originalUrl}`,
    ),
  );
};

/**
 * Error handler cuoi cung. Phai co 4 tham so de Express nhan dien.
 * KHONG de lo thuong dot lo — chi AppError moi co body "safe".
 */
export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  let appError: AppError;

  if (error instanceof AppError) {
    appError = error;
  } else if (isZodError(error)) {
    appError = AppError.validation(formatZodIssues(error), 'Du lieu gui len khong hop le');
  } else {
    // Loi la ngoai le khong mong doi — log day du server-side, tra ve thong diep chung.
    const cause = error as Error | undefined;
    logger.error(
      {
        err: cause,
        method: req.method,
        path: req.originalUrl,
        userId: req.user?.id,
      },
      'Unhandled error',
    );
    appError = new AppError(ERROR_CODES.INTERNAL_ERROR, undefined, { cause: error });
  }

  if (appError.status >= 500) {
    logger.error(
      {
        code: appError.code,
        message: appError.message,
        method: req.method,
        path: req.originalUrl,
        cause: appError.cause,
      },
      'Server error',
    );
  } else {
    logger.warn(
      { code: appError.code, method: req.method, path: req.originalUrl },
      'Client error',
    );
  }

  const body: ErrorBody = {
    error: {
      code: appError.code,
      message: appError.message,
    },
  };

  // Chi lo chi tiet cho dev. Production chi nen lo thieu, quy tac bao mat.
  if (!isProduction && appError.details !== undefined) {
    body.error.details = appError.details;
  }
  if (!isProduction && error instanceof Error && error.stack) {
    body.error.stack = error.stack;
  }

  res.status(appError.status).json(body);
};
