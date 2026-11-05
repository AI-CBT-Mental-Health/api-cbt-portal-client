/**
 * Error code chuan hoa. Moi code anh xa toi HTTP status cu the va thong diep
 * tieng Viet than thien cho UI.
 */
export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  ACCOUNT_INACTIVE: 'ACCOUNT_INACTIVE',
  RATE_LIMITED: 'RATE_LIMITED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  DATABASE_ERROR: 'DATABASE_ERROR',
  CRITICAL_RISK: 'CRITICAL_RISK',
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  ENCRYPTION_REQUIRED: 'ENCRYPTION_REQUIRED',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 422,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  TOKEN_EXPIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  ACCOUNT_LOCKED: 423,
  ACCOUNT_INACTIVE: 403,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  INTERNAL_ERROR: 500,
  DATABASE_ERROR: 500,
  CRITICAL_RISK: 409,
  INVALID_STATE_TRANSITION: 409,
  ENCRYPTION_REQUIRED: 409,
};

const DEFAULT_MESSAGE: Record<ErrorCode, string> = {
  VALIDATION_ERROR: 'Du lieu gui len khong hop le',
  UNAUTHENTICATED: 'Chua dang nhap hoac phien da het han',
  INVALID_CREDENTIALS: 'Email hoac mat khau khong dung',
  TOKEN_EXPIRED: 'Phien dang nhap da het han, vui long dang nhap lai',
  FORBIDDEN: 'Ban khong co quyen thuc hien thao tac nay',
  NOT_FOUND: 'Khong tim thay du lieu',
  CONFLICT: 'Du lieu da ton tai',
  ACCOUNT_LOCKED: 'Tai khoan dang bi khoa tam thoi do dang nhap sai nhieu lan',
  ACCOUNT_INACTIVE: 'Tai khoan da bi vo hieu hoa',
  RATE_LIMITED: 'Ban thao tac qua nhanh, vui long thu lai sau',
  PAYLOAD_TOO_LARGE: 'Du lieu gui len qua lon',
  INTERNAL_ERROR: 'Da co loi xay ra, vui long thu lai',
  DATABASE_ERROR: 'Loi truy van co so du lieu',
  CRITICAL_RISK: 'Phat hien nguy co tram cam nghiem trong, can xu ly khan cap',
  INVALID_STATE_TRANSITION: 'Trang thai hien tai khong cho phep thao tac nay',
  ENCRYPTION_REQUIRED: 'Can ma hoa dau cuoi — hai ben da thiet lap khoa',
};

export interface AppErrorOptions {
  /** Chi tiet loi cho dev, KHONG tra ve client trong production. */
  details?: unknown;
  /** Nguyen nhan goc, chi dung de log server-side. */
  cause?: unknown;
  /** Ghi de status neu can. */
  status?: number;
}

/**
 * Loi nghiep vu co ma, an toan de tra ve client.
 * Khong bao gio chua thong tin nhay cam trong `message`.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message?: string, options: AppErrorOptions = {}) {
    const finalMessage = message ?? DEFAULT_MESSAGE[code];
    super(finalMessage, { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.status = options.status ?? STATUS_BY_CODE[code];
    if (options.details !== undefined) {
      this.details = options.details;
    }
    Error.captureStackTrace(this, AppError);
  }

  static notFound(resource = 'Du lieu'): AppError {
    return new AppError(ERROR_CODES.NOT_FOUND, `Khong tim thay ${resource}`);
  }

  static validation(details: unknown, message?: string): AppError {
    return new AppError(ERROR_CODES.VALIDATION_ERROR, message, { details });
  }

  static forbidden(message?: string): AppError {
    return new AppError(ERROR_CODES.FORBIDDEN, message);
  }

  static conflict(message?: string): AppError {
    return new AppError(ERROR_CODES.CONFLICT, message);
  }
}
