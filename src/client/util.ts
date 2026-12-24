/** Browser-side helpers: path math, validation, error text, formatting. */
import { en, t, type MessageKey } from './i18n'

/** Join truthy class names. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/** Last path segment; root or trailing-slash-only paths yield an empty string. */
export function basename(input: string): string {
  const trimmed = input.replace(/[\\/]+$/, '')
  if (trimmed === '') return ''
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

/** Parent directory of a POSIX-style path (used to seed the move picker). */
export function parentPath(input: string): string {
  const trimmed = input.replace(/\/+$/, '')
  if (trimmed === '') return input.startsWith('/') ? '/' : ''
  const idx = trimmed.lastIndexOf('/')
  if (idx < 0) return ''
  if (idx === 0) return '/'
  return trimmed.slice(0, idx)
}

/** Append one path segment to a parent directory. */
export function joinPath(parent: string, child: string): string {
  const cleanChild = child.replace(/^[\\/]+/, '')
  const cleanParent = parent.replace(/\/+$/, '')
  if (cleanChild === '') return cleanParent || '/'
  if (cleanParent === '') return '/' + cleanChild
  return cleanParent + '/' + cleanChild
}

/** Validate a single new directory segment (mirrors Host FR-03 rules). */
export function validateDirName(raw: string): string | null {
  const name = raw.trim()
  if (name === '') return t('validate.dirNameRequired')
  if (name === '.' || name === '..') return t('validate.dirNameDots')
  if (/[\\/]/.test(name)) return t('validate.dirNameSeparator')
  if (/[\u0000-\u001f\u007f]/.test(name)) return t('validate.dirNameControl')
  if (/[<>:"|?*]/.test(name)) return t('validate.dirNameForbidden')
  if (name.length > 120) return t('validate.dirNameTooLong')
  return null
}

/** Validate a display name (rename / create group / workspace title). */
export function validateDisplayName(raw: string, label: string): string | null {
  const name = raw.trim()
  if (name === '') return t('validate.nameRequired', { label })
  if (/[\u0000-\u001f\u007f]/.test(name)) return t('validate.nameControl', { label })
  if (name.length > 120) return t('validate.nameTooLong', { label })
  return null
}

/** Localized message mapped from error.code, with a safe fallback for unknown codes. */
function describeCode(code: string, message?: string): string {
  const key = ('error.' + code) as MessageKey
  if (key in en) return t(key)
  if (message !== undefined && message.trim() !== '') return message
  return t('error.failed', { code })
}

function apiErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && code !== '' ? code : null
}

export function describeError(error: unknown): string {
  const code = apiErrorCode(error)
  if (code !== null) return describeCode(code, error instanceof Error ? error.message : undefined)
  if (error instanceof Error && error.message.trim() !== '') return error.message
  return t('error.failedRetry')
}

export function describeBatchFailure(failure: { code: string; message: string }): string {
  return describeCode(failure.code, failure.message)
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return String(Math.round(bytes)) + ' B'
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value = value / 1024
    unit += 1
  }
  return value.toFixed(value >= 100 ? 0 : 1) + ' ' + units[unit]
}

export interface CrossDiskDetails {
  from?: string
  to?: string
  affectedWorkspaces?: number
  ungroupedSessions?: number
  fileCount?: number
  files?: number
  totalFiles?: number
  totalBytes?: number
  bytes?: number
  [key: string]: unknown
}

export function readCrossDiskDetails(value: unknown): CrossDiskDetails | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as CrossDiskDetails
}

export function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** True for codes where keeping the form open and showing the message inline is right. */
export function isRecoverableFormError(error: unknown): boolean {
  const code = apiErrorCode(error)
  if (code === null) return false
  switch (code) {
    case 'invalid-request':
    case 'group-not-found':
    case 'group-path-invalid':
    case 'group-path-conflict':
    case 'workspace-name-invalid':
    case 'workspace-path-invalid':
    case 'workspace-path-exists':
    case 'workspace-path-conflict':
    case 'move-target-in-source':
      return true
    default:
      return false
  }
}
