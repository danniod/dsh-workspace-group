/** Browser-side helpers: path math, validation, error text, formatting. */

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
  if (name === '') return '请输入目录名称'
  if (name === '.' || name === '..') return '目录名称不能是 . 或 ..'
  if (/[\\/]/.test(name)) return '目录名称不能包含路径分隔符 / 或 \\'
  if (/[\u0000-\u001f\u007f]/.test(name)) return '目录名称不能包含控制字符'
  if (/[<>:"|?*]/.test(name)) return '目录名称不能包含 < > : " | ? * 等字符'
  if (name.length > 120) return '目录名称不能超过 120 个字符'
  return null
}

/** Validate a display name (rename / create group / workspace title). */
export function validateDisplayName(raw: string, label: string): string | null {
  const name = raw.trim()
  if (name === '') return '请输入' + label
  if (/[\u0000-\u001f\u007f]/.test(name)) return label + '不能包含控制字符'
  if (name.length > 120) return label + '不能超过 120 个字符'
  return null
}

/** Human-readable Chinese message mapped from error.code. */
const ERROR_MESSAGES: Record<string, string> = {
  'invalid-request': '请求参数不合法，请检查输入后重试',
  'group-not-found': '工作组空间不存在，可能已被移除，请刷新后重试',
  'group-path-invalid': '目录路径无效：请选择一个已存在的绝对路径目录',
  'group-path-conflict': '该目录已被其他工作组空间占用，或与现有组空间存在包含关系',
  'workspace-name-invalid': '目录名称不合法：不能为空，不能包含 / 或 \\，也不能是 . 或 ..',
  'workspace-path-invalid': '工作区路径无效，请检查目录名称',
  'workspace-path-exists': '目标目录已存在，无法直接创建',
  'workspace-path-conflict': '目标目录与现有工作区冲突，请更换目录名称',
  'move-target-in-source': '不能将目录移动到自身或其子目录中',
  'move-cross-disk-required-confirm': '跨磁盘移动需要二次确认',
  'cross-disk-confirm-required': '跨磁盘移动需要二次确认',
  'confirm-required': '该操作需要二次确认',
  'delete-required-confirm': '删除操作需要二次确认',
  'batch-limit-exceeded': '单次批处理数量超出上限，请减少勾选项后分批操作',
  'picker-not-available': '当前环境不支持目录浏览',
  'internal-error': '宿主内部错误，请稍后重试',
  'network-error': '无法连接到宿主服务，请检查服务状态后重试',
  'invalid-response': '宿主返回了无法识别的响应，请刷新后重试',
}

function apiErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && code !== '' ? code : null
}

export function describeError(error: unknown): string {
  const code = apiErrorCode(error)
  if (code !== null) {
    const mapped = ERROR_MESSAGES[code]
    if (mapped !== undefined) return mapped
    if (error instanceof Error && error.message.trim() !== '') return error.message
    return '操作失败（' + code + '）'
  }
  if (error instanceof Error && error.message.trim() !== '') return error.message
  return '操作失败，请稍后重试'
}

export function describeBatchFailure(failure: { code: string; message: string }): string {
  const mapped = ERROR_MESSAGES[failure.code]
  if (mapped !== undefined) return mapped
  if (failure.message.trim() !== '') return failure.message
  return failure.code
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
