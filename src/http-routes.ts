/** HTTP routes for /api/group-spaces (prefix registration on ctx.webServer). */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  API_PREFIX, ERROR_CODES, type ApiErrorBody, type BatchOp, type RemoveMode,
} from './contract.js'
import { errorMessage, GroupSpaceError } from './errors.js'
import type { GroupSpaceService } from './group-space-service.js'

/** Optional logger used by the route handler. */
export interface RouteLogger {
  warn(format: string, ...args: unknown[]): void
  error?(format: string, ...args: unknown[]): void
}

/** Route handler options. */
export interface GroupSpaceRouteOptions {
  maxBodyBytes?: number
  logger?: RouteLogger | undefined
}

/** Minimal webServer surface required for route registration. */
export interface WebServerLike {
  register(route: {
    kind: 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
}

/** HTTP handler with full response ownership. */
export type GroupSpaceRequestHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) {
    res.end()
    return
  }
  const payload = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('content-length', String(Buffer.byteLength(payload)))
  res.end(payload)
}

function errorBody(code: string, message: string, details?: unknown): ApiErrorBody {
  if (details === undefined) return { error: { code, message } }
  return { error: { code, message, details } }
}

function sendNotFound(res: ServerResponse): void {
  sendJson(res, 404, errorBody('not-found', '未知接口'))
}

function sendMethodNotAllowed(res: ServerResponse, allowed: readonly string[], method: string): void {
  res.setHeader('allow', allowed.join(', '))
  sendJson(res, 405, errorBody('method-not-allowed', '不支持的请求方法: ' + method))
}

async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buffer: Buffer = typeof chunk === 'string'
      ? Buffer.from(chunk)
      : Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk as Uint8Array)
    total += buffer.length
    if (total > maxBytes) {
      throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '请求体超过上限 ' + maxBytes + ' 字节', { maxBytes }, 413)
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function parseJsonObject(text: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '请求体不是合法 JSON')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '请求体必须为 JSON 对象')
  }
  return parsed as Record<string, unknown>
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  const text = (await readRawBody(req, maxBytes)).trim()
  if (text.length === 0) return {}
  return parseJsonObject(text)
}

async function readOptionalJsonBody(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown> | undefined> {
  const text = (await readRawBody(req, maxBytes)).trim()
  if (text.length === 0) return undefined
  return parseJsonObject(text)
}

function requireString(body: Record<string, unknown>, field: string): string {
  const value = body[field]
  if (typeof value !== 'string' || value.length === 0) {
    throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, field + ' 必须为非空字符串', { field })
  }
  return value
}

function optionalString(body: Record<string, unknown>, field: string): string | undefined {
  const value = body[field]
  if (value === undefined) return undefined
  if (typeof value !== 'string') {
    throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, field + ' 必须为字符串', { field })
  }
  return value
}

function optionalBoolean(body: Record<string, unknown>, field: string): boolean | undefined {
  const value = body[field]
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') {
    throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, field + ' 必须为布尔值', { field })
  }
  return value
}

function requireRemoveMode(body: Record<string, unknown>): RemoveMode {
  const value = body.mode
  if (value !== 'delete-sessions' && value !== 'keep-ungrouped') {
    throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, 'mode 必须为 delete-sessions 或 keep-ungrouped', { field: 'mode' })
  }
  return value
}

function requireBatchOp(value: unknown): BatchOp {
  if (value !== 'archive' && value !== 'unarchive' && value !== 'remove' && value !== 'delete') {
    throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, 'op 必须为 archive/unarchive/remove/delete', { field: 'op' })
  }
  return value
}

function requireStringArray(body: Record<string, unknown>, field: string): string[] {
  const value = body[field]
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, field + ' 必须为字符串数组', { field })
  }
  return value.filter((item): item is string => typeof item === 'string')
}

/** Build the request handler serving every /api/group-spaces route. */
export function createGroupSpaceHandler(
  service: GroupSpaceService,
  options: GroupSpaceRouteOptions = {},
): GroupSpaceRequestHandler {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES
  return async (req, res) => {
    try {
      await dispatch(service, req, res, maxBodyBytes)
    } catch (error) {
      const failure = error instanceof GroupSpaceError ? error : GroupSpaceError.from(error)
      if (!(error instanceof GroupSpaceError)) {
        options.logger?.error?.('groupSpaces route error: ' + errorMessage(error))
      }
      sendJson(res, failure.status, failure.toJSON())
    }
  }
}

async function dispatch(
  service: GroupSpaceService,
  req: IncomingMessage,
  res: ServerResponse,
  maxBodyBytes: number,
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase()
  const url = new URL(req.url ?? '/', 'http://localhost')
  const pathname = url.pathname
  if (pathname !== API_PREFIX && !pathname.startsWith(API_PREFIX + '/')) {
    sendNotFound(res)
    return
  }
  const rest = pathname.slice(API_PREFIX.length)
  let segments: string[]
  try {
    segments = rest.split('/').filter(part => part.length > 0).map(part => decodeURIComponent(part))
  } catch {
    throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '路径编码无效')
  }

  // GET/POST /api/group-spaces
  if (segments.length === 0) {
    if (method === 'GET') {
      sendJson(res, 200, { snapshot: service.snapshot() })
      return
    }
    if (method === 'POST') {
      const body = await readJsonBody(req, maxBodyBytes)
      const inputPath = requireString(body, 'path')
      const name = optionalString(body, 'name')
      const record = await service.create(inputPath, name)
      const group = service.viewOf(record.id)
      if (group === undefined) {
        throw new GroupSpaceError(ERROR_CODES.INTERNAL_ERROR, '创建后无法读取组空间', { id: record.id })
      }
      sendJson(res, 200, { group })
      return
    }
    sendMethodNotAllowed(res, ['GET', 'POST'], method)
    return
  }

  // POST /api/group-spaces/batch
  if (segments.length === 1 && segments[0] === 'batch') {
    if (method !== 'POST') {
      sendMethodNotAllowed(res, ['POST'], method)
      return
    }
    const body = await readJsonBody(req, maxBodyBytes)
    const op = requireBatchOp(body.op)
    const ids = requireStringArray(body, 'ids')
    const mode = body.mode === undefined ? undefined : requireRemoveMode(body)
    const confirm = optionalBoolean(body, 'confirm')
    const result = await service.batch(op, ids, { mode, confirm })
    sendJson(res, 200, { result })
    return
  }

  // GET /api/group-spaces/import/preview
  if (segments.length === 2 && segments[0] === 'import' && segments[1] === 'preview') {
    if (method !== 'GET') {
      sendMethodNotAllowed(res, ['GET'], method)
      return
    }
    const requested = url.searchParams.get('path')
    const preview = await service.importPreview(requested === null || requested.length === 0 ? undefined : requested)
    sendJson(res, 200, { preview })
    return
  }

  // POST /api/group-spaces/import/dismiss
  if (segments.length === 2 && segments[0] === 'import' && segments[1] === 'dismiss') {
    if (method !== 'POST') {
      sendMethodNotAllowed(res, ['POST'], method)
      return
    }
    await service.dismissImport()
    sendJson(res, 200, { ok: true })
    return
  }

  // POST /api/group-spaces/import
  if (segments.length === 1 && segments[0] === 'import') {
    if (method !== 'POST') {
      sendMethodNotAllowed(res, ['POST'], method)
      return
    }
    const body = await readJsonBody(req, maxBodyBytes)
    const sourcePath = optionalString(body, 'path')
    const result = await service.importFromWorkspaceJson(sourcePath)
    sendJson(res, 200, { result })
    return
  }

  // picker routes
  if (segments.length === 2 && segments[0] === 'picker') {
    if (segments[1] === 'list') {
      if (method !== 'GET') {
        sendMethodNotAllowed(res, ['GET'], method)
        return
      }
      const requested = url.searchParams.get('path')
      const listing = await service.pickerList(requested === null || requested.length === 0 ? undefined : requested)
      sendJson(res, 200, { listing })
      return
    }
    if (segments[1] === 'mkdir') {
      if (method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'], method)
        return
      }
      const body = await readJsonBody(req, maxBodyBytes)
      const parent = requireString(body, 'parent')
      const name = requireString(body, 'name')
      const created = await service.pickerMkdir(parent, name)
      sendJson(res, 200, { path: created.path })
      return
    }
  }

  // /api/group-spaces/:id
  if (segments.length === 1) {
    const id = segments[0]
    if (method === 'PATCH') {
      const body = await readJsonBody(req, maxBodyBytes)
      const name = optionalString(body, 'name')
      const archived = optionalBoolean(body, 'archived')
      const setDefault = optionalBoolean(body, 'setDefault')
      if (service.get(id) === undefined) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_NOT_FOUND, '组空间不存在: ' + id, { id })
      }
      if (name !== undefined) await service.rename(id, name)
      if (archived !== undefined) await service.setArchived(id, archived)
      if (setDefault === true) await service.setDefault(id)
      const group = service.viewOf(id)
      if (group === undefined) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_NOT_FOUND, '组空间不存在: ' + id, { id })
      }
      sendJson(res, 200, { group })
      return
    }
    if (method === 'DELETE') {
      const body = await readOptionalJsonBody(req, maxBodyBytes)
      const queryConfirm = url.searchParams.get('confirm')
      const bodyConfirm = body !== undefined && typeof body.confirm === 'boolean' ? body.confirm : undefined
      const confirm = bodyConfirm ?? (queryConfirm === 'true' || queryConfirm === '1')
      const result = await service.delete(id, confirm)
      sendJson(res, 200, { result })
      return
    }
    sendMethodNotAllowed(res, ['PATCH', 'DELETE'], method)
    return
  }

  // /api/group-spaces/:id/:action
  if (segments.length === 2) {
    const id = segments[0]
    const action = segments[1]
    if (action === 'move') {
      if (method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'], method)
        return
      }
      const body = await readJsonBody(req, maxBodyBytes)
      const targetPath = requireString(body, 'targetPath')
      const confirmCrossDisk = optionalBoolean(body, 'confirmCrossDisk')
      const result = await service.move(id, targetPath, confirmCrossDisk)
      sendJson(res, 200, { result })
      return
    }
    if (action === 'remove') {
      if (method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'], method)
        return
      }
      const body = await readJsonBody(req, maxBodyBytes)
      const mode = requireRemoveMode(body)
      const result = await service.remove(id, mode)
      sendJson(res, 200, { result })
      return
    }
    if (action === 'delete') {
      if (method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'], method)
        return
      }
      const body = await readJsonBody(req, maxBodyBytes)
      const confirm = optionalBoolean(body, 'confirm')
      const result = await service.delete(id, confirm)
      sendJson(res, 200, { result })
      return
    }
    if (action === 'workspaces') {
      if (method !== 'POST') {
        sendMethodNotAllowed(res, ['POST'], method)
        return
      }
      const body = await readJsonBody(req, maxBodyBytes)
      const dirName = requireString(body, 'dirName')
      const displayName = optionalString(body, 'displayName')
      const workspace = await service.createWorkspace(id, dirName, displayName)
      sendJson(res, 200, { workspace, workspacePath: workspace.path, title: workspace.title })
      return
    }
  }

  sendNotFound(res)
}

/** Register the single prefix route for /api/group-spaces; returns its disposer. */
export function registerGroupSpaceRoutes(
  webServer: WebServerLike,
  service: GroupSpaceService,
  options: GroupSpaceRouteOptions = {},
): () => void {
  return webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: createGroupSpaceHandler(service, options),
  })
}
