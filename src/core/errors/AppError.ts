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
  VALIDATION_ERROR: 'Dữ liệu gửi lên không hợp lệ',
  UNAUTHENTICATED: 'Chưa đăng nhập hoặc phiên đã hết hạn',
  INVALID_CREDENTIALS: 'Email hoặc mật khẩu không đúng',
  TOKEN_EXPIRED: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này',
  NOT_FOUND: 'Không tìm thấy dữ liệu',
  CONFLICT: 'Dữ liệu đã tồn tại',
  ACCOUNT_LOCKED: 'Tài khoản đang bị khóa tạm thời do đăng nhập sai nhiều lần',
  ACCOUNT_INACTIVE: 'Tài khoản đã bị vô hiệu hóa',
  RATE_LIMITED: 'Bạn thao tác quá nhanh, vui lòng thử lại sau',
  PAYLOAD_TOO_LARGE: 'Dữ liệu gửi lên quá lớn',
  INTERNAL_ERROR: 'Đã có lỗi xảy ra, vui lòng thử lại',
  DATABASE_ERROR: 'Lỗi truy vấn cơ sở dữ liệu',
  CRITICAL_RISK: 'Phát hiện nguy cơ trầm cảm nghiêm trọng, cần xử lý khẩn cấp',
  INVALID_STATE_TRANSITION: 'Trạng thái hiện tại không cho phép thao tác này',
  ENCRYPTION_REQUIRED: 'Cần mã hóa đầu cuối — hai bên đã thiết lập khóa',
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

  static notFound(resource = 'Dữ liệu'): AppError {
    return new AppError(ERROR_CODES.NOT_FOUND, `Không tìm thấy ${resource}`);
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
