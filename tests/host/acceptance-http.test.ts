import { promises as fsp } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { API_PREFIX, type PluginConfig } from '../../src/contract.js'
import { FileSystemOps } from '../../src/file-system-ops.js'
import { GroupSpaceService } from '../../src/group-space-service.js'
import { createGroupSpaceHandler } from '../../src/http-routes.js'
import { MemoryGroupSpaceStore, MemoryWorkspaceBridge, makeTempDir } from './helpers.js'

interface TestServer {
  base: string
  service: GroupSpaceService
  store: MemoryGroupSpaceStore
  bridge: MemoryWorkspaceBridge
  close: () => Promise<void>
}

interface ServerOptions {
  config?: Partial<PluginConfig>
  maxBodyBytes?: number
  crossDisk?: boolean
}

let root: string
let home: string
let alphaDir: string
let betaDir: string
let servers: TestServer[] = []

beforeEach(async () => {
  root = await makeTempDir('wg-http-accept-')
  home = path.join(root, 'home')
  alphaDir = path.join(root, 'alpha')
  betaDir = path.join(root, 'beta')
  await fsp.mkdir(home)
  await fsp.mkdir(alphaDir)
  await fsp.mkdir(betaDir)
})

afterEach(async () => {
  for (const server of servers) await server.close()
  servers = []
  await fsp.rm(root, { recursive: true, force: true })
})

async function startServer(options: ServerOptions = {}): Promise<TestServer> {
  const fs = new FileSystemOps({
    home: () => home,
    devOf: options.crossDisk === true
      ? async p => (p === alphaDir || p.startsWith(alphaDir + path.sep) ? 1 : 2)
      : undefined,
  })
  const store = new MemoryGroupSpaceStore()
  const bridge = new MemoryWorkspaceBridge()
  const service = new GroupSpaceService({ store, fs, bridge, config: options.config ?? {} })
  const handler = createGroupSpaceHandler(service, options.maxBodyBytes === undefined ? {} : { maxBodyBytes: options.maxBodyBytes })
  const server = createServer((req, res) => { void handler(req, res) })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address() as AddressInfo
  const testServer: TestServer = {
    base: 'http://127.0.0.1:' + String(address.port),
    service,
    store,
    bridge,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => (error ? reject(error) : resolve()))
      server.closeAllConnections()
    }),
  }
  servers.push(testServer)
  return testServer
}

async function request(method: string, url: string, body?: unknown): Promise<Response> {
  if (body === undefined) return await fetch(url, { method })
  return await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
}

async function requestRaw(method: string, url: string, raw: string): Promise<Response> {
  return await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: raw })
}

async function parse(response: Response): Promise<Record<string, any>> {
  return await response.json() as Record<string, any>
}

function keys(value: Record<string, unknown>): string[] {
  return Object.keys(value).sort()
}

async function exists(target: string): Promise<boolean> {
  try {
    await fsp.stat(target)
    return true
  } catch {
    return false
  }
}

describe('验收 · HTTP 层', () => {
  it('未知路由、未知动作返回 404，非法百分号编码返回 400', async () => {
    const server = await startServer()
    const unknownUrls = [
      server.base + '/api/other',
      server.base + API_PREFIX + '/unknown/deeper/path',
      server.base + API_PREFIX + '/batch/extra/segments',
      server.base + API_PREFIX + '/some-id/unknown-action',
    ]
    for (const url of unknownUrls) {
      const response = await fetch(url)
      expect(response.status).toBe(404)
      const body = await parse(response)
      expect(keys(body)).toEqual(['error'])
      expect(keys(body.error)).toEqual(['code', 'message'])
      expect(body.error.code).toBe('not-found')
      expect(typeof body.error.message).toBe('string')
    }

    const malformed = await fetch(server.base + API_PREFIX + '/%E0%A4%A')
    expect(malformed.status).toBe(400)
    const malformedBody = await parse(malformed)
    expect(keys(malformedBody)).toEqual(['error'])
    expect(keys(malformedBody.error)).toEqual(['code', 'message'])
    expect(malformedBody.error.code).toBe('invalid-request')
  })

  it('方法不符返回 405 与 Allow 头（覆盖全部子路由）', async () => {
    const server = await startServer()
    const group = (await parse(await request('POST', server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, any>
    const id = String(group.id)
    const cases: Array<[string, string, string]> = [
      ['PUT', server.base + API_PREFIX, 'GET, POST'],
      ['GET', server.base + API_PREFIX + '/batch', 'POST'],
      ['DELETE', server.base + API_PREFIX + '/batch', 'POST'],
      ['POST', server.base + API_PREFIX + '/picker/list', 'GET'],
      ['GET', server.base + API_PREFIX + '/picker/mkdir', 'POST'],
      ['GET', server.base + API_PREFIX + '/' + id, 'PATCH, DELETE'],
      ['GET', server.base + API_PREFIX + '/' + id + '/move', 'POST'],
      ['GET', server.base + API_PREFIX + '/' + id + '/remove', 'POST'],
      ['GET', server.base + API_PREFIX + '/' + id + '/delete', 'POST'],
      ['GET', server.base + API_PREFIX + '/' + id + '/workspaces', 'POST'],
    ]
    for (const [method, url, allow] of cases) {
      const response = await fetch(url, { method })
      expect(response.status).toBe(405)
      expect(response.headers.get('allow')).toBe(allow)
      const body = await parse(response)
      expect(keys(body)).toEqual(['error'])
      expect(keys(body.error)).toEqual(['code', 'message'])
      expect(body.error.code).toBe('method-not-allowed')
      expect(typeof body.error.message).toBe('string')
    }
  })

  it('非法 JSON 与非对象请求体返回 400 invalid-request', async () => {
    const server = await startServer()
    const group = (await parse(await request('POST', server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, any>
    const urls = [
      server.base + API_PREFIX,
      server.base + API_PREFIX + '/' + String(group.id) + '/move',
    ]
    for (const url of urls) {
      for (const raw of ['{not json', '[]', 'null', '"text"', '123']) {
        const response = await requestRaw('POST', url, raw)
        expect(response.status).toBe(400)
        const body = await parse(response)
        expect(keys(body)).toEqual(['error'])
        expect(keys(body.error)).toEqual(['code', 'message'])
        expect(body.error.code).toBe('invalid-request')
      }
    }

    const emptyBody = await requestRaw('POST', server.base + API_PREFIX, '   ')
    expect(emptyBody.status).toBe(400)
    const emptyError = (await parse(emptyBody)).error as Record<string, any>
    expect(emptyError.code).toBe('invalid-request')
    expect(emptyError.details).toEqual({ field: 'path' })

    const badDelete = await requestRaw('DELETE', server.base + API_PREFIX + '/' + String(group.id), '{bad')
    expect(badDelete.status).toBe(400)
    expect(((await parse(badDelete)).error as Record<string, any>).code).toBe('invalid-request')
  })

  it('请求字段类型或取值非法时返回 400 且 details.field 指向字段', async () => {
    const server = await startServer()
    const group = (await parse(await request('POST', server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, any>
    const id = String(group.id)
    const fieldCases: Array<[string, string, unknown, string]> = [
      ['POST', server.base + API_PREFIX, { path: 123 }, 'path'],
      ['POST', server.base + API_PREFIX, { path: alphaDir, name: 5 }, 'name'],
      ['POST', server.base + API_PREFIX + '/batch', { op: 'archive', ids: 'not-array' }, 'ids'],
      ['POST', server.base + API_PREFIX + '/batch', { op: 'nope', ids: [] }, 'op'],
      ['POST', server.base + API_PREFIX + '/batch', { op: 'remove', ids: [id], mode: 'bogus' }, 'mode'],
      ['POST', server.base + API_PREFIX + '/' + id + '/move', { targetPath: 5 }, 'targetPath'],
      ['POST', server.base + API_PREFIX + '/' + id + '/move', { targetPath: path.join(betaDir, 'x'), confirmCrossDisk: 'yes' }, 'confirmCrossDisk'],
      ['POST', server.base + API_PREFIX + '/' + id + '/remove', {}, 'mode'],
      ['POST', server.base + API_PREFIX + '/' + id + '/delete', { confirm: 'yes' }, 'confirm'],
      ['POST', server.base + API_PREFIX + '/' + id + '/workspaces', { dirName: 5 }, 'dirName'],
      ['PATCH', server.base + API_PREFIX + '/' + id, { archived: 'yes' }, 'archived'],
      ['PATCH', server.base + API_PREFIX + '/' + id, { name: 5 }, 'name'],
      ['PATCH', server.base + API_PREFIX + '/' + id, { setDefault: 'yes' }, 'setDefault'],
    ]
    for (const [method, url, body, field] of fieldCases) {
      const response = await request(method, url, body)
      expect(response.status).toBe(400)
      const error = (await parse(response)).error as Record<string, any>
      expect(error.code).toBe('invalid-request')
      expect(keys(error)).toEqual(['code', 'details', 'message'])
      expect(error.details).toEqual({ field })
    }
  })

  it('未知 id 在全部按 id 路由上返回 404 且 details 含 id', async () => {
    const server = await startServer()
    const missing = 'missing-id'
    const cases: Array<[string, string, unknown]> = [
      ['PATCH', API_PREFIX + '/' + missing, { name: 'x' }],
      ['DELETE', API_PREFIX + '/' + missing + '?confirm=true', undefined],
      ['POST', API_PREFIX + '/' + missing + '/move', { targetPath: path.join(betaDir, 'moved') }],
      ['POST', API_PREFIX + '/' + missing + '/remove', { mode: 'keep-ungrouped' }],
      ['POST', API_PREFIX + '/' + missing + '/delete', { confirm: true }],
      ['POST', API_PREFIX + '/' + missing + '/workspaces', { dirName: 'w1' }],
    ]
    for (const [method, suffix, body] of cases) {
      const response = await request(method, server.base + suffix, body)
      expect(response.status).toBe(404)
      const responseBody = await parse(response)
      expect(keys(responseBody)).toEqual(['error'])
      const error = responseBody.error as Record<string, any>
      expect(keys(error)).toEqual(['code', 'details', 'message'])
      expect(error.code).toBe('group-not-found')
      expect(error.details).toEqual({ id: missing })
      expect(typeof error.message).toBe('string')
    }
  })

  it('响应封包结构：snapshot/group/workspace 严格键集合', async () => {
    const server = await startServer()
    const initial = await fetch(server.base + API_PREFIX)
    expect(initial.status).toBe(200)
    const initialBody = await parse(initial)
    expect(keys(initialBody)).toEqual(['snapshot'])
    expect(keys(initialBody.snapshot)).toEqual(['groups'])
    expect(initialBody.snapshot.groups).toEqual([])

    const created = await request('POST', server.base + API_PREFIX, { path: alphaDir, name: 'Alpha' })
    expect(created.status).toBe(200)
    const createdBody = await parse(created)
    expect(keys(createdBody)).toEqual(['group'])
    const group = createdBody.group
    expect(keys(group)).toEqual([
      'archived', 'createdAt', 'id', 'isDefault', 'name', 'path', 'sessionCount', 'updatedAt', 'workspaceCount', 'workspaces',
    ])
    expect(group.workspaces).toEqual([])
    expect(group.workspaceCount).toBe(0)
    expect(group.sessionCount).toBe(0)

    const snapshotBody = await parse(await fetch(server.base + API_PREFIX))
    expect(keys(snapshotBody)).toEqual(['snapshot'])
    expect(keys(snapshotBody.snapshot)).toEqual(['defaultGroupSpaceId', 'groups'])
    expect(snapshotBody.snapshot.defaultGroupSpaceId).toBe(group.id)
    expect(keys(snapshotBody.snapshot.groups[0])).toEqual(keys(group))

    const wsResponse = await request('POST', server.base + API_PREFIX + '/' + String(group.id) + '/workspaces', {
      dirName: 'w1',
      displayName: 'Workspace One',
    })
    expect(wsResponse.status).toBe(200)
    const wsBody = await parse(wsResponse)
    expect(keys(wsBody)).toEqual(['title', 'workspace', 'workspacePath'])
    expect(keys(wsBody.workspace)).toEqual(['path', 'sessionIds', 'title', 'workspaceId'])
    expect(wsBody.workspacePath).toBe(path.join(alphaDir, 'w1'))
    expect(wsBody.title).toBe('Workspace One')
    expect(wsBody.workspace.title).toBe('Workspace One')
  })

  it('响应封包结构：result 与 picker 封包严格键集合', async () => {
    const server = await startServer()
    const gammaDir = path.join(root, 'gamma')
    await fsp.mkdir(gammaDir)
    const alpha = (await parse(await request('POST', server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, any>
    const beta = (await parse(await request('POST', server.base + API_PREFIX, { path: betaDir }))).group as Record<string, any>
    const gamma = (await parse(await request('POST', server.base + API_PREFIX, { path: gammaDir }))).group as Record<string, any>

    const batchResponse = await request('POST', server.base + API_PREFIX + '/batch', { op: 'archive', ids: [beta.id] })
    expect(batchResponse.status).toBe(200)
    const batchBody = await parse(batchResponse)
    expect(keys(batchBody)).toEqual(['result'])
    expect(keys(batchBody.result)).toEqual(['failed', 'op', 'succeeded'])
    expect(batchBody.result).toEqual({ op: 'archive', succeeded: [beta.id], failed: [] })

    const target = path.join(root, 'relocated-alpha')
    const moveResponse = await request('POST', server.base + API_PREFIX + '/' + String(alpha.id) + '/move', { targetPath: target })
    expect(moveResponse.status).toBe(200)
    const moveBody = await parse(moveResponse)
    expect(keys(moveBody)).toEqual(['result'])
    expect(keys(moveBody.result)).toEqual(['affectedWorkspaces', 'crossDisk', 'from', 'to', 'ungroupedSessions'])
    expect(moveBody.result).toMatchObject({ from: alphaDir, to: target, crossDisk: false, affectedWorkspaces: 0, ungroupedSessions: 0 })

    const removeResponse = await request('POST', server.base + API_PREFIX + '/' + String(alpha.id) + '/remove', { mode: 'keep-ungrouped' })
    expect(removeResponse.status).toBe(200)
    const removeBody = await parse(removeResponse)
    expect(keys(removeBody)).toEqual(['result'])
    expect(keys(removeBody.result)).toEqual(['deletedSessions', 'id', 'keptUngroupedSessions'])
    expect(removeBody.result).toEqual({ id: alpha.id, deletedSessions: 0, keptUngroupedSessions: 0 })

    const deleteResponse = await request('POST', server.base + API_PREFIX + '/' + String(gamma.id) + '/delete', { confirm: true })
    expect(deleteResponse.status).toBe(200)
    const deleteBody = await parse(deleteResponse)
    expect(keys(deleteBody)).toEqual(['result'])
    expect(keys(deleteBody.result)).toEqual(['deletedPath', 'deletedSessions', 'id'])
    expect(deleteBody.result).toEqual({ id: gamma.id, deletedSessions: 0, deletedPath: gammaDir })

    const listingResponse = await fetch(server.base + API_PREFIX + '/picker/list?path=' + encodeURIComponent(root))
    expect(listingResponse.status).toBe(200)
    const listingBody = await parse(listingResponse)
    expect(keys(listingBody)).toEqual(['listing'])
    expect(keys(listingBody.listing)).toEqual(['entries', 'home', 'parent', 'path', 'truncated'])
    expect(listingBody.listing.path).toBe(root)
    expect(listingBody.listing.entries.length).toBeGreaterThan(0)
    for (const entry of listingBody.listing.entries) {
      expect(keys(entry)).toEqual(['name', 'path'])
    }

    const mkdirResponse = await request('POST', server.base + API_PREFIX + '/picker/mkdir', { parent: root, name: 'created-dir' })
    expect(mkdirResponse.status).toBe(200)
    const mkdirBody = await parse(mkdirResponse)
    expect(keys(mkdirBody)).toEqual(['path'])
    expect(mkdirBody.path).toBe(path.join(root, 'created-dir'))
  })

  it('错误封包与状态映射：400/409/412/413 的 code、details 与封包形状', async () => {
    const server = await startServer({ crossDisk: true, maxBodyBytes: 1024, config: { batchOperationLimit: 2 } })
    const missingDir = path.join(root, 'missing-dir')
    const createInvalid = await request('POST', server.base + API_PREFIX, { path: missingDir })
    expect(createInvalid.status).toBe(400)
    const createInvalidBody = await parse(createInvalid)
    expect(keys(createInvalidBody)).toEqual(['error'])
    expect(keys(createInvalidBody.error)).toEqual(['code', 'details', 'message'])
    expect(createInvalidBody.error.code).toBe('group-path-invalid')
    expect(createInvalidBody.error.details).toMatchObject({ path: missingDir })

    const alpha = (await parse(await request('POST', server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, any>

    const duplicate = await request('POST', server.base + API_PREFIX, { path: alphaDir })
    expect(duplicate.status).toBe(409)
    const duplicateError = (await parse(duplicate)).error as Record<string, any>
    expect(duplicateError.code).toBe('group-path-conflict')
    expect(duplicateError.details).toMatchObject({ path: alphaDir, conflictWith: alpha.id, conflictPath: alphaDir })

    const badName = await request('POST', server.base + API_PREFIX + '/' + String(alpha.id) + '/workspaces', { dirName: 'a/b', displayName: 'x' })
    expect(badName.status).toBe(400)
    const badNameError = (await parse(badName)).error as Record<string, any>
    expect(badNameError.code).toBe('workspace-name-invalid')
    expect(badNameError.details).toEqual({ dirName: 'a/b' })

    await fsp.writeFile(path.join(alphaDir, 'occupied'), 'x')
    const pathOccupied = await request('POST', server.base + API_PREFIX + '/' + String(alpha.id) + '/workspaces', { dirName: 'occupied', displayName: 'x' })
    expect(pathOccupied.status).toBe(400)
    const occupiedError = (await parse(pathOccupied)).error as Record<string, any>
    expect(occupiedError.code).toBe('workspace-path-invalid')
    expect(occupiedError.details).toMatchObject({ path: path.join(alphaDir, 'occupied') })

    const inside = await request('POST', server.base + API_PREFIX + '/' + String(alpha.id) + '/move', { targetPath: path.join(alphaDir, 'inner') })
    expect(inside.status).toBe(400)
    const insideError = (await parse(inside)).error as Record<string, any>
    expect(insideError.code).toBe('move-target-in-source')
    expect(insideError.details).toEqual({ from: alphaDir, to: path.join(alphaDir, 'inner') })

    const crossTarget = path.join(root, 'cross-move-target')
    const cross = await request('POST', server.base + API_PREFIX + '/' + String(alpha.id) + '/move', { targetPath: crossTarget })
    expect(cross.status).toBe(412)
    const crossError = (await parse(cross)).error as Record<string, any>
    expect(crossError.code).toBe('cross-disk-confirm-required')
    expect(crossError.details).toEqual({
      from: alphaDir,
      to: crossTarget,
      crossDisk: true,
      affectedWorkspaces: 0,
      ungroupedSessions: 0,
    })

    const deleteUnconfirmed = await request('POST', server.base + API_PREFIX + '/' + String(alpha.id) + '/delete', {})
    expect(deleteUnconfirmed.status).toBe(412)
    const deleteError = (await parse(deleteUnconfirmed)).error as Record<string, any>
    expect(deleteError.code).toBe('confirm-required')
    expect(deleteError.details).toEqual({ id: alpha.id })

    const batchUnconfirmed = await request('POST', server.base + API_PREFIX + '/batch', { op: 'delete', ids: [alpha.id] })
    expect(batchUnconfirmed.status).toBe(412)
    const batchError = (await parse(batchUnconfirmed)).error as Record<string, any>
    expect(batchError.code).toBe('confirm-required')
    expect(batchError.details).toEqual({ op: 'delete' })

    const tooMany = await request('POST', server.base + API_PREFIX + '/batch', { op: 'archive', ids: ['a', 'b', 'c'] })
    expect(tooMany.status).toBe(400)
    const tooManyError = (await parse(tooMany)).error as Record<string, any>
    expect(tooManyError.code).toBe('batch-limit-exceeded')
    expect(tooManyError.details).toEqual({ limit: 2, count: 3 })

    const oversized = await request('POST', server.base + API_PREFIX, { path: alphaDir, name: 'x'.repeat(1200) })
    expect(oversized.status).toBe(413)
    const oversizedError = (await parse(oversized)).error as Record<string, any>
    expect(oversizedError.code).toBe('invalid-request')
    expect(oversizedError.details).toEqual({ maxBytes: 1024 })
  })

  it('跨盘移动 412 不改变状态，确认后 200 返回 result 并迁移工作区', async () => {
    const server = await startServer({ crossDisk: true })
    const alpha = (await parse(await request('POST', server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, any>
    const wsResponse = await request('POST', server.base + API_PREFIX + '/' + String(alpha.id) + '/workspaces', { dirName: 'w1', displayName: 'W1' })
    expect(wsResponse.status).toBe(200)
    const target = path.join(root, 'cross-disk-moved')

    const blocked = await request('POST', server.base + API_PREFIX + '/' + String(alpha.id) + '/move', { targetPath: target })
    expect(blocked.status).toBe(412)
    const blockedError = (await parse(blocked)).error as Record<string, any>
    expect(blockedError.code).toBe('cross-disk-confirm-required')
    expect(blockedError.details).toEqual({
      from: alphaDir,
      to: target,
      crossDisk: true,
      affectedWorkspaces: 1,
      ungroupedSessions: 0,
    })
    const snapshotBlocked = (await parse(await fetch(server.base + API_PREFIX))).snapshot
    expect(snapshotBlocked.groups[0].path).toBe(alphaDir)
    expect(await exists(path.join(alphaDir, 'w1'))).toBe(true)
    expect(await exists(target)).toBe(false)

    const confirmed = await request('POST', server.base + API_PREFIX + '/' + String(alpha.id) + '/move', { targetPath: target, confirmCrossDisk: true })
    expect(confirmed.status).toBe(200)
    const confirmedBody = await parse(confirmed)
    expect(keys(confirmedBody)).toEqual(['result'])
    expect(confirmedBody.result).toEqual({
      from: alphaDir,
      to: target,
      crossDisk: true,
      affectedWorkspaces: 1,
      ungroupedSessions: 0,
    })
    const snapshotAfter = (await parse(await fetch(server.base + API_PREFIX))).snapshot
    expect(snapshotAfter.groups[0].path).toBe(target)
    expect(snapshotAfter.groups[0].workspaces[0].path).toBe(path.join(target, 'w1'))
    expect(await exists(path.join(target, 'w1'))).toBe(true)
    expect(await exists(alphaDir)).toBe(false)
  })

  it('HTTP batch：未确认 412，确认后返回 succeeded/failed 明细', async () => {
    const server = await startServer()
    const alpha = (await parse(await request('POST', server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, any>
    const homeGroup = (await parse(await request('POST', server.base + API_PREFIX, { path: home }))).group as Record<string, any>

    const noConfirm = await request('POST', server.base + API_PREFIX + '/batch', { op: 'remove', ids: [alpha.id], mode: 'keep-ungrouped' })
    expect(noConfirm.status).toBe(412)
    const noConfirmError = (await parse(noConfirm)).error as Record<string, any>
    expect(noConfirmError.code).toBe('confirm-required')
    expect(noConfirmError.details).toEqual({ op: 'remove' })
    expect(server.store.getRecord(alpha.id)).toBeDefined()

    const partially = await request('POST', server.base + API_PREFIX + '/batch', { op: 'delete', ids: [alpha.id, homeGroup.id, 'missing-id'], confirm: true })
    expect(partially.status).toBe(200)
    const partialBody = await parse(partially)
    expect(keys(partialBody)).toEqual(['result'])
    expect(keys(partialBody.result)).toEqual(['failed', 'op', 'succeeded'])
    expect(partialBody.result.op).toBe('delete')
    expect(partialBody.result.succeeded).toEqual([alpha.id])
    expect(partialBody.result.failed).toHaveLength(2)
    expect(keys(partialBody.result.failed[0])).toEqual(['code', 'id', 'message'])
    expect(partialBody.result.failed[0]).toMatchObject({ id: homeGroup.id, code: 'invalid-request' })
    expect(partialBody.result.failed[1]).toMatchObject({ id: 'missing-id', code: 'group-not-found' })
    expect(server.store.getRecord(alpha.id)).toBeUndefined()
    expect(await exists(alphaDir)).toBe(false)
    expect(server.store.getRecord(homeGroup.id)).toBeDefined()
    expect(await exists(home)).toBe(true)
  })
})
