/** Typed fetch client for the Host API at API_PREFIX. */
import {
  API_PREFIX,
  type BatchFailure,
  type BatchOp,
  type BatchRequest,
  type BatchResult,
  type CreateGroupRequest,
  type CreateWorkspaceRequest,
  type DeleteGroupRequest,
  type DeleteResult,
  type GroupSpacesSnapshot,
  type GroupSpaceView,
  type MoveGroupRequest,
  type MoveResult,
  type PickerEntry,
  type PickerListing,
  type PickerMkdirRequest,
  type RemoveGroupRequest,
  type RemoveMode,
  type RemoveResult,
  type UpdateGroupRequest,
  type WorkspaceSummary,
} from '../contract'
import { basename, numberOrUndefined, stringOrUndefined } from './util'

/** Error thrown for every non-2xx API response (or transport failure with code network-error). */
export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly details?: unknown

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.details = details
  }
}

export interface CreatedWorkspace {
  workspaceId?: string
  workspacePath?: string
  path?: string
  title?: string
  workspace?: WorkspaceSummary
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readErrorBody(payload: unknown): { code: string; message: string; details?: unknown } | null {
  if (!isRecord(payload) || !isRecord(payload.error)) return null
  const code = payload.error.code
  if (typeof code !== 'string') return null
  const message = typeof payload.error.message === 'string' ? payload.error.message : code
  return { code, message, details: payload.error.details }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  query?: Record<string, string | boolean | undefined>
}

function serializeQuery(query: RequestOptions['query']): string {
  if (!query) return ''
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue
    params.set(key, typeof value === 'boolean' ? String(value) : value)
  }
  const text = params.toString()
  return text === '' ? '' : '?' + text
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = API_PREFIX + path + serializeQuery(options.query)
  const method = options.method ?? 'GET'
  const init: RequestInit = { method, headers: { Accept: 'application/json' } }
  if (options.body !== undefined) {
    init.headers = { Accept: 'application/json', 'Content-Type': 'application/json' }
    init.body = JSON.stringify(options.body)
  }
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (cause) {
    throw new ApiError('network-error', '无法连接到宿主服务', 0, cause)
  }
  let text = ''
  try {
    text = await response.text()
  } catch {
    text = ''
  }
  let payload: unknown = undefined
  if (text !== '') {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = undefined
    }
  }
  if (!response.ok) {
    const err = readErrorBody(payload)
    throw new ApiError(
      err?.code ?? 'http-' + String(response.status),
      err?.message ?? '请求失败（HTTP ' + String(response.status) + '）',
      response.status,
      err?.details,
    )
  }
  return payload as T
}

/** Unwrap { key: value } envelopes and tolerate bare payloads. */
function unwrap(payload: unknown, key: string): unknown {
  if (isRecord(payload) && key in payload) return payload[key]
  return payload
}

function normalizeWorkspace(raw: unknown): WorkspaceSummary | null {
  if (!isRecord(raw)) return null
  const path = typeof raw.path === 'string' ? raw.path : ''
  const workspaceId = typeof raw.workspaceId === 'string'
    ? raw.workspaceId
    : typeof raw.id === 'string'
      ? raw.id
      : ''
  if (path === '' && workspaceId === '') return null
  const sessionIds = Array.isArray(raw.sessionIds)
    ? raw.sessionIds.filter((id): id is string => typeof id === 'string')
    : []
  const title = typeof raw.title === 'string' && raw.title !== '' ? raw.title : basename(path)
  return { workspaceId, path, title, sessionIds }
}

function normalizeGroup(raw: unknown): GroupSpaceView | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' ? raw.id : ''
  const path = typeof raw.path === 'string' ? raw.path : ''
  if (id === '' || path === '') return null
  const workspaces: WorkspaceSummary[] = []
  if (Array.isArray(raw.workspaces)) {
    for (const item of raw.workspaces) {
      const ws = normalizeWorkspace(item)
      if (ws !== null) workspaces.push(ws)
    }
  }
  const name = typeof raw.name === 'string' && raw.name !== '' ? raw.name : basename(path) || path
  const sessionTotal = workspaces.reduce((sum, ws) => sum + ws.sessionIds.length, 0)
  return {
    id,
    name,
    path,
    archived: raw.archived === true,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    isDefault: raw.isDefault === true,
    workspaces,
    workspaceCount: typeof raw.workspaceCount === 'number' ? raw.workspaceCount : workspaces.length,
    sessionCount: typeof raw.sessionCount === 'number' ? raw.sessionCount : sessionTotal,
  }
}

function normalizeGroupOrThrow(payload: unknown): GroupSpaceView {
  const raw = unwrap(payload, 'group')
  const group = normalizeGroup(raw)
  if (group === null) throw new ApiError('invalid-response', '宿主返回了无法识别的工作组空间数据', 0)
  return group
}

function normalizeSnapshot(raw: unknown): GroupSpacesSnapshot {
  if (!isRecord(raw)) return { groups: [] }
  const groups: GroupSpaceView[] = []
  if (Array.isArray(raw.groups)) {
    for (const item of raw.groups) {
      const group = normalizeGroup(item)
      if (group !== null) groups.push(group)
    }
  }
  return {
    groups,
    defaultGroupSpaceId: stringOrUndefined(raw.defaultGroupSpaceId),
    lastPickerDirectory: stringOrUndefined(raw.lastPickerDirectory),
  }
}

function normalizeEntry(raw: unknown): PickerEntry | null {
  if (!isRecord(raw)) return null
  const name = typeof raw.name === 'string' ? raw.name : ''
  const path = typeof raw.path === 'string' ? raw.path : ''
  if (name === '' || path === '') return null
  return { name, path }
}

function normalizeListing(raw: unknown): PickerListing {
  if (!isRecord(raw)) {
    return { path: '', parent: null, home: '', entries: [], truncated: false }
  }
  const entries: PickerEntry[] = []
  if (Array.isArray(raw.entries)) {
    for (const item of raw.entries) {
      const entry = normalizeEntry(item)
      if (entry !== null) entries.push(entry)
    }
  }
  return {
    path: typeof raw.path === 'string' ? raw.path : '',
    parent: typeof raw.parent === 'string' ? raw.parent : null,
    home: typeof raw.home === 'string' ? raw.home : '',
    entries,
    truncated: raw.truncated === true,
  }
}

function normalizeMoveResult(raw: unknown, label: string, targetPath: string): MoveResult {
  if (!isRecord(raw)) {
    return { from: label, to: targetPath, crossDisk: false, affectedWorkspaces: 0, ungroupedSessions: 0 }
  }
  const from = typeof raw.from === 'string' ? raw.from : ''
  const to = typeof raw.to === 'string' ? raw.to : targetPath
  return {
    from: from !== '' ? from : label,
    to,
    crossDisk: raw.crossDisk === true,
    affectedWorkspaces: numberOrUndefined(raw.affectedWorkspaces) ?? 0,
    ungroupedSessions: numberOrUndefined(raw.ungroupedSessions) ?? 0,
  }
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export async function getSnapshot(): Promise<GroupSpacesSnapshot> {
  const payload = await request<unknown>('', { query: { includeArchived: true } })
  return normalizeSnapshot(unwrap(payload, 'snapshot'))
}

export async function createGroup(path: string, name?: string): Promise<GroupSpaceView> {
  const body: CreateGroupRequest = name !== undefined && name.trim() !== '' ? { path, name: name.trim() } : { path }
  const payload = await request<unknown>('', { method: 'POST', body })
  return normalizeGroupOrThrow(payload)
}

export async function updateGroup(id: string, patch: UpdateGroupRequest): Promise<GroupSpaceView | null> {
  const payload = await request<unknown>('/' + encodeURIComponent(id), { method: 'PATCH', body: patch })
  return normalizeGroup(unwrap(payload, 'group'))
}

/** targetPath is the FULL new absolute path (not the parent directory). */
export async function moveGroup(id: string, targetPath: string, confirmCrossDisk?: boolean): Promise<MoveResult> {
  const body: MoveGroupRequest = confirmCrossDisk === true ? { targetPath, confirmCrossDisk: true } : { targetPath }
  const payload = await request<unknown>('/' + encodeURIComponent(id) + '/move', { method: 'POST', body })
  // Fallback "from" when the Host omits it; the real source path comes from the result payload.
  return normalizeMoveResult(unwrap(payload, 'result'), '', targetPath)
}

export async function removeGroup(id: string, mode: RemoveMode): Promise<RemoveResult | null> {
  const body: RemoveGroupRequest = { mode }
  const payload = await request<unknown>('/' + encodeURIComponent(id) + '/remove', { method: 'POST', body })
  const raw = unwrap(payload, 'result')
  if (!isRecord(raw)) return null
  return {
    id: typeof raw.id === 'string' ? raw.id : id,
    deletedSessions: numberOrUndefined(raw.deletedSessions) ?? 0,
    keptUngroupedSessions: numberOrUndefined(raw.keptUngroupedSessions) ?? 0,
  }
}

export async function deleteGroup(id: string, confirm: boolean): Promise<DeleteResult | null> {
  const body: DeleteGroupRequest = { confirm }
  const payload = await request<unknown>('/' + encodeURIComponent(id) + '/delete', { method: 'POST', body })
  const raw = unwrap(payload, 'result')
  if (!isRecord(raw)) return null
  return {
    id: typeof raw.id === 'string' ? raw.id : id,
    deletedSessions: numberOrUndefined(raw.deletedSessions) ?? 0,
    deletedPath: typeof raw.deletedPath === 'string' ? raw.deletedPath : '',
  }
}

export async function batch(op: BatchOp, ids: string[], mode?: RemoveMode, confirm?: boolean): Promise<BatchResult> {
  const body: BatchRequest = { op, ids }
  if (mode !== undefined) body.mode = mode
  if (confirm !== undefined) body.confirm = confirm
  const payload = await request<unknown>('/batch', { method: 'POST', body })
  const raw = unwrap(payload, 'result')
  if (!isRecord(raw)) return { op, succeeded: [], failed: [] }
  const succeeded = Array.isArray(raw.succeeded)
    ? raw.succeeded.filter((id): id is string => typeof id === 'string')
    : []
  const failed: BatchFailure[] = []
  if (Array.isArray(raw.failed)) {
    for (const item of raw.failed) {
      if (!isRecord(item) || typeof item.id !== 'string') continue
      const code = typeof item.code === 'string' ? item.code : 'unknown'
      const message = typeof item.message === 'string' ? item.message : code
      failed.push({ id: item.id, code, message })
    }
  }
  const resultOp = typeof raw.op === 'string' ? (raw.op as BatchOp) : op
  return { op: resultOp, succeeded, failed }
}

function normalizeCreatedWorkspace(raw: unknown): CreatedWorkspace {
  if (!isRecord(raw)) return {}
  const out: CreatedWorkspace = {}
  let source: Record<string, unknown> = raw
  if (isRecord(raw.workspace)) {
    source = raw.workspace
    const ws = normalizeWorkspace(raw.workspace)
    if (ws !== null) out.workspace = ws
  }
  const workspacePath = stringOrUndefined(raw.workspacePath) ?? stringOrUndefined(source.path)
  if (workspacePath !== undefined) out.workspacePath = workspacePath
  const path = stringOrUndefined(source.path)
  if (path !== undefined) out.path = path
  if (out.workspace !== undefined) {
    if (out.workspacePath === undefined && out.workspace.path !== '') out.workspacePath = out.workspace.path
    if (out.path === undefined) out.path = out.workspace.path
    out.workspaceId = out.workspace.workspaceId
  }
  const title = stringOrUndefined(raw.title) ?? stringOrUndefined(source.title)
  if (title !== undefined) out.title = title
  if (out.workspaceId === undefined) {
    const workspaceId = stringOrUndefined(raw.workspaceId) ?? stringOrUndefined(source.workspaceId)
    if (workspaceId !== undefined) out.workspaceId = workspaceId
  }
  return out
}

export async function createWorkspace(groupId: string, dirName: string, displayName: string): Promise<CreatedWorkspace> {
  const body: CreateWorkspaceRequest = { dirName, displayName }
  const payload = await request<unknown>('/' + encodeURIComponent(groupId) + '/workspaces', { method: 'POST', body })
  return normalizeCreatedWorkspace(payload)
}

export async function pickerList(path?: string): Promise<PickerListing> {
  const query = path !== undefined && path !== '' ? { path } : undefined
  const payload = await request<unknown>('/picker/list', { query })
  return normalizeListing(unwrap(payload, 'listing'))
}

export async function pickerMkdir(parent: string, name: string): Promise<{ path: string }> {
  const body: PickerMkdirRequest = { parent, name }
  const payload = await request<unknown>('/picker/mkdir', { method: 'POST', body })
  const raw = isRecord(payload) ? payload : {}
  return { path: typeof raw.path === 'string' ? raw.path : '' }
}
