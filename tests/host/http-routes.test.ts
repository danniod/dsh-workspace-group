import { promises as fsp } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { API_PREFIX } from '../../src/contract.js'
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

let root: string
let home: string
let alphaDir: string
let betaDir: string
let servers: TestServer[] = []

beforeEach(async () => {
  root = await makeTempDir()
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

async function startServer(options: { maxBodyBytes?: number; crossDisk?: boolean } = {}): Promise<TestServer> {
  const fs = new FileSystemOps({
    home: () => home,
    devOf: options.crossDisk === true
      ? async (p) => (p === alphaDir || p.startsWith(alphaDir + path.sep) ? 1 : 2)
      : undefined,
  })
  const store = new MemoryGroupSpaceStore()
  const bridge = new MemoryWorkspaceBridge()
  const service = new GroupSpaceService({ store, fs, bridge, config: { defaultPickerDirectory: root } })
  const handler = createGroupSpaceHandler(service, { maxBodyBytes: options.maxBodyBytes })
  const server = createServer((req, res) => { void handler(req, res) })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address() as AddressInfo
  const testServer: TestServer = {
    base: 'http://127.0.0.1:' + String(address.port),
    service,
    store,
    bridge,
    close: () => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()) }),
  }
  servers.push(testServer)
  return testServer
}

async function postJson(url: string, body: unknown): Promise<Response> {
  return await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return await response.json() as Record<string, unknown>
}

describe('HTTP /api/group-spaces routes', () => {
  it('GET returns the snapshot envelope and POST creates a group', async () => {
    const server = await startServer()
    const initial = await fetch(server.base + API_PREFIX)
    expect(initial.status).toBe(200)
    expect(await json(initial)).toEqual({ snapshot: { groups: [] } })

    const created = await postJson(server.base + API_PREFIX, { path: alphaDir, name: 'Alpha' })
    expect(created.status).toBe(200)
    const createdBody = await json(created)
    const group = createdBody.group as Record<string, unknown>
    expect(group.name).toBe('Alpha')
    expect(group.path).toBe(alphaDir)
    expect(group.isDefault).toBe(true)
    expect(group.workspaceCount).toBe(0)

    const after = await json(await fetch(server.base + API_PREFIX))
    const snapshot = after.snapshot as { groups: unknown[]; defaultGroupSpaceId: string }
    expect(snapshot.groups).toHaveLength(1)
    expect(snapshot.defaultGroupSpaceId).toBe(group.id)
  })

  it('maps domain errors to contract HTTP statuses', async () => {
    const server = await startServer()
    await postJson(server.base + API_PREFIX, { path: alphaDir })

    const duplicate = await postJson(server.base + API_PREFIX, { path: alphaDir })
    expect(duplicate.status).toBe(409)
    const duplicateBody = await json(duplicate)
    expect((duplicateBody.error as Record<string, unknown>).code).toBe('group-path-conflict')

    const invalid = await postJson(server.base + API_PREFIX, { path: 'relative/path' })
    expect(invalid.status).toBe(400)
    expect(((await json(invalid)).error as Record<string, unknown>).code).toBe('group-path-invalid')

    const missingField = await postJson(server.base + API_PREFIX, {})
    expect(missingField.status).toBe(400)
    expect(((await json(missingField)).error as Record<string, unknown>).code).toBe('invalid-request')

    const badJson = await fetch(server.base + API_PREFIX, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    })
    expect(badJson.status).toBe(400)
    expect(((await json(badJson)).error as Record<string, unknown>).code).toBe('invalid-request')
  })

  it('returns 404 for unknown routes and 405 for wrong methods', async () => {
    const server = await startServer()
    const unknown = await fetch(server.base + API_PREFIX + '/nope/deeper/path')
    expect(unknown.status).toBe(404)
    expect(((await json(unknown)).error as Record<string, unknown>).code).toBe('not-found')

    const wrongMethod = await fetch(server.base + API_PREFIX, { method: 'PUT' })
    expect(wrongMethod.status).toBe(405)
    expect(wrongMethod.headers.get('allow')).toBe('GET, POST')
    expect(((await json(wrongMethod)).error as Record<string, unknown>).code).toBe('method-not-allowed')

    const wrongBatch = await fetch(server.base + API_PREFIX + '/batch', { method: 'GET' })
    expect(wrongBatch.status).toBe(405)
    expect(wrongBatch.headers.get('allow')).toBe('POST')
  })

  it('PATCH updates name, archived and default in one call', async () => {
    const server = await startServer()
    const first = (await json(await postJson(server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, unknown>
    const second = (await json(await postJson(server.base + API_PREFIX, { path: betaDir }))).group as Record<string, unknown>
    void first

    const patched = await fetch(server.base + API_PREFIX + '/' + String(second.id), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '  Renamed  ', archived: true, setDefault: true }),
    })
    expect(patched.status).toBe(200)
    const group = (await json(patched)).group as Record<string, unknown>
    expect(group.name).toBe('Renamed')
    expect(group.archived).toBe(true)
    expect(group.isDefault).toBe(true)

    const missing = await fetch(server.base + API_PREFIX + '/missing', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'x' }),
    })
    expect(missing.status).toBe(404)
    expect(((await json(missing)).error as Record<string, unknown>).code).toBe('group-not-found')
  })

  it('creates a workspace and returns both workspace summary and flat path/title', async () => {
    const server = await startServer()
    const group = (await json(await postJson(server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, unknown>
    const response = await postJson(server.base + API_PREFIX + '/' + String(group.id) + '/workspaces', {
      dirName: 'w1',
      displayName: 'Workspace One',
    })
    expect(response.status).toBe(200)
    const body = await json(response)
    const workspace = body.workspace as Record<string, unknown>
    expect(workspace.path).toBe(path.join(alphaDir, 'w1'))
    expect(workspace.title).toBe('Workspace One')
    expect(body.workspacePath).toBe(path.join(alphaDir, 'w1'))
    expect(body.title).toBe('Workspace One')
    expect(await fsp.stat(path.join(alphaDir, 'w1')).then(s => s.isDirectory())).toBe(true)
  })

  it('move returns 412 for cross-disk without confirmation and succeeds with it', async () => {
    const server = await startServer({ crossDisk: true })
    const group = (await json(await postJson(server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, unknown>
    const target = path.join(betaDir, 'moved')
    const url = server.base + API_PREFIX + '/' + String(group.id) + '/move'

    const blocked = await postJson(url, { targetPath: target })
    expect(blocked.status).toBe(412)
    const blockedError = (await json(blocked)).error as Record<string, unknown>
    expect(blockedError.code).toBe('cross-disk-confirm-required')
    expect(blockedError.details).toMatchObject({ from: alphaDir, to: target, crossDisk: true })

    const confirmed = await postJson(url, { targetPath: target, confirmCrossDisk: true })
    expect(confirmed.status).toBe(200)
    const result = (await json(confirmed)).result as Record<string, unknown>
    expect(result.from).toBe(alphaDir)
    expect(result.to).toBe(target)
    expect(result.crossDisk).toBe(true)
  })

  it('remove, delete and batch enforce confirmations and confirm batch limits', async () => {
    const server = await startServer()
    const alpha = (await json(await postJson(server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, unknown>
    const beta = (await json(await postJson(server.base + API_PREFIX, { path: betaDir }))).group as Record<string, unknown>
    await fsp.mkdir(path.join(alphaDir, 'w1'))
    server.bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1'])

    const removed = await postJson(server.base + API_PREFIX + '/' + String(alpha.id) + '/remove', { mode: 'keep-ungrouped' })
    expect(removed.status).toBe(200)
    expect((await json(removed)).result).toEqual({ id: alpha.id, deletedSessions: 0, keptUngroupedSessions: 1 })

    const deleteNoConfirm = await postJson(server.base + API_PREFIX + '/' + String(beta.id) + '/delete', {})
    expect(deleteNoConfirm.status).toBe(412)
    expect(((await json(deleteNoConfirm)).error as Record<string, unknown>).code).toBe('confirm-required')

    const deleteConfirmed = await postJson(server.base + API_PREFIX + '/' + String(beta.id) + '/delete', { confirm: true })
    expect(deleteConfirmed.status).toBe(200)
    expect(((await json(deleteConfirmed)).result as Record<string, unknown>).deletedPath).toBe(betaDir)

    const gammaDir = path.join(root, 'gamma')
    await fsp.mkdir(gammaDir)
    const gamma = (await json(await postJson(server.base + API_PREFIX, { path: gammaDir }))).group as Record<string, unknown>
    const batchDelete = await postJson(server.base + API_PREFIX + '/batch', { op: 'delete', ids: [gamma.id], confirm: true })
    expect(batchDelete.status).toBe(200)
    expect((await json(batchDelete)).result).toMatchObject({ op: 'delete', succeeded: [gamma.id], failed: [] })

    const batchNoConfirm = await postJson(server.base + API_PREFIX + '/batch', { op: 'delete', ids: [String(gamma.id)] })
    expect(batchNoConfirm.status).toBe(412)
  })

  it('DELETE /:id accepts body or query confirmation', async () => {
    const server = await startServer()
    const one = (await json(await postJson(server.base + API_PREFIX, { path: alphaDir }))).group as Record<string, unknown>
    const twoDir = path.join(root, 'two')
    await fsp.mkdir(twoDir)
    const two = (await json(await postJson(server.base + API_PREFIX, { path: twoDir }))).group as Record<string, unknown>

    const noConfirm = await fetch(server.base + API_PREFIX + '/' + String(one.id), { method: 'DELETE' })
    expect(noConfirm.status).toBe(412)

    const queryConfirm = await fetch(server.base + API_PREFIX + '/' + String(one.id) + '?confirm=true', { method: 'DELETE' })
    expect(queryConfirm.status).toBe(200)
    expect(((await json(queryConfirm)).result as Record<string, unknown>).deletedPath).toBe(alphaDir)

    const bodyConfirm = await fetch(server.base + API_PREFIX + '/' + String(two.id), {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    })
    expect(bodyConfirm.status).toBe(200)
  })

  it('picker list and mkdir routes return listing and path', async () => {
    const server = await startServer()
    const listingResponse = await fetch(server.base + API_PREFIX + '/picker/list')
    expect(listingResponse.status).toBe(200)
    const listing = ((await json(listingResponse)).listing as Record<string, unknown>)
    expect(listing.path).toBe(root)
    expect((listing.entries as Array<Record<string, unknown>>).some(entry => entry.name === 'alpha')).toBe(true)

    const explicit = await fetch(server.base + API_PREFIX + '/picker/list?path=' + encodeURIComponent(path.join(root, 'alpha')))
    expect(((await json(explicit)).listing as Record<string, unknown>).path).toBe(alphaDir)

    const mkdir = await postJson(server.base + API_PREFIX + '/picker/mkdir', { parent: root, name: 'created-by-picker' })
    expect(mkdir.status).toBe(200)
    expect((await json(mkdir)).path).toBe(path.join(root, 'created-by-picker'))
    expect(await fsp.stat(path.join(root, 'created-by-picker')).then(s => s.isDirectory())).toBe(true)

    const existing = await postJson(server.base + API_PREFIX + '/picker/mkdir', { parent: root, name: 'created-by-picker' })
    expect(existing.status).toBe(409)
  })

  it('rejects oversized request bodies', async () => {
    const server = await startServer({ maxBodyBytes: 40 })
    const response = await postJson(server.base + API_PREFIX, { path: alphaDir, name: 'x'.repeat(100) })
    expect(response.status).toBe(413)
    expect(((await json(response)).error as Record<string, unknown>).code).toBe('invalid-request')
  })

  it('import/preview, import and import/dismiss drive first-run initialization', async () => {
    const server = await startServer()
    const source = path.join(root, 'workspace.json')
    await fsp.writeFile(source, JSON.stringify({
      unit: { name: 'workspace', version: 2 },
      global: { defaultWorkspaceId: 'ws-1' },
      tables: {
        workspaces: {
          'ws-1': { path: path.join(alphaDir, 'one'), title: 'One', sessionIds: ['s-1'] },
          'ws-2': { path: path.join(betaDir, 'two'), title: 'Two', sessionIds: [] },
        },
      },
    }))

    const previewResponse = await fetch(server.base + API_PREFIX + '/import/preview?path=' + encodeURIComponent(source))
    expect(previewResponse.status).toBe(200)
    const preview = (await json(previewResponse)).preview as Record<string, unknown>
    expect(preview.exists).toBe(true)
    expect(preview.totalWorkspaces).toBe(2)
    expect((preview.candidates as unknown[]).length).toBe(2)

    const badMethod = await postJson(server.base + API_PREFIX + '/import/preview', {})
    expect(badMethod.status).toBe(405)

    const importResponse = await postJson(server.base + API_PREFIX + '/import', { path: source })
    expect(importResponse.status).toBe(200)
    const result = (await json(importResponse)).result as Record<string, unknown>
    expect((result.created as unknown[]).length).toBe(2)

    const snapshot = (await json(await fetch(server.base + API_PREFIX))).snapshot as Record<string, unknown>
    expect(snapshot.importInitialized).toBe(true)
    expect((snapshot.groups as unknown[]).length).toBe(2)

    const dismiss = await postJson(server.base + API_PREFIX + '/import/dismiss', {})
    expect(dismiss.status).toBe(200)
    expect(await json(dismiss)).toEqual({ ok: true })

    await fsp.writeFile(source, '{invalid')
    const invalid = await postJson(server.base + API_PREFIX + '/import', { path: source })
    expect(invalid.status).toBe(400)
    expect(((await json(invalid)).error as Record<string, unknown>).code).toBe('import-source-invalid')
  })
})
