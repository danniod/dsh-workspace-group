/** Host error type and HTTP status mapping. */
import { ERROR_CODES, type ApiErrorBody, type ErrorCode } from './contract.js'

/** HTTP status for every contract error code. */
export const ERROR_HTTP_STATUS: Readonly<Record<ErrorCode, number>> = {
  [ERROR_CODES.INVALID_REQUEST]: 400,
  [ERROR_CODES.GROUP_NOT_FOUND]: 404,
  [ERROR_CODES.GROUP_PATH_INVALID]: 400,
  [ERROR_CODES.GROUP_PATH_CONFLICT]: 409,
  [ERROR_CODES.WORKSPACE_NAME_INVALID]: 400,
  [ERROR_CODES.WORKSPACE_PATH_INVALID]: 400,
  [ERROR_CODES.MOVE_TARGET_IN_SOURCE]: 400,
  [ERROR_CODES.CROSS_DISK_CONFIRM_REQUIRED]: 412,
  [ERROR_CODES.CONFIRM_REQUIRED]: 412,
  [ERROR_CODES.BATCH_LIMIT_EXCEEDED]: 400,
  [ERROR_CODES.IMPORT_SOURCE_INVALID]: 400,
  [ERROR_CODES.INTERNAL_ERROR]: 500,
}

/** Structured error surfaced over HTTP as { error: { code, message, details? } }. */
export class GroupSpaceError extends Error {
  readonly code: ErrorCode
  readonly details: unknown
  readonly status: number

  constructor(code: ErrorCode, message: string, details?: unknown, status?: number) {
    super(message)
    this.name = 'GroupSpaceError'
    this.code = code
    this.details = details
    this.status = status ?? ERROR_HTTP_STATUS[code]
  }

  toJSON(): ApiErrorBody {
    if (this.details === undefined) {
      return { error: { code: this.code, message: this.message } }
    }
    return { error: { code: this.code, message: this.message, details: this.details } }
  }

  static is(error: unknown): error is GroupSpaceError {
    return error instanceof GroupSpaceError
  }

  static from(error: unknown, fallbackMessage = '内部错误'): GroupSpaceError {
    if (error instanceof GroupSpaceError) return error
    const cause = error instanceof Error ? error.message : String(error)
    return new GroupSpaceError(ERROR_CODES.INTERNAL_ERROR, fallbackMessage, { cause })
  }
}

/** Human-readable message for an unknown thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
