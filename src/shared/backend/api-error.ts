const STATUS = {
  AUTH_UNAUTHORIZED: 401,
  ACCOUNT_DELETED: 403,
  USER_INVALID_HANDLE: 400,
  RATE_LIMIT_EXCEEDED: 429,
  RATE_LIMIT_UNAVAILABLE: 503,
  EXTERNAL_SERVICE_ERROR: 500,
  INTERNAL_ERROR: 500,
} as const;

type AppErrorOptions = { statusCode?: number; context?: Record<string, unknown>; cause?: Error };

/** A failure on the server that a route turns into a status and a message. */
export class AppError extends Error {
  readonly code: keyof typeof STATUS;
  readonly statusCode: number;
  readonly context?: Record<string, unknown>;

  constructor(code: keyof typeof STATUS, message: string, options: AppErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.statusCode = options.statusCode ?? STATUS[code];
    this.context = options.context;
  }
}
