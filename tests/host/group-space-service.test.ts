import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PluginConfig } from '../../src/contract.js'
import { FileSystemOps, type FileSystem } from '../../src/file-system-ops.js'
import { GroupSpaceService } from '../../src/group-space-service.js'
import { MemoryGroupSpaceStore, MemoryWorkspaceBridge, makeTempDir } from './helpers.js'

interface HarnessOptions {
  config?: Partial<PluginConfig>
  devOf?: (p: string) => Promise<number>
  homeFn?: () => string
  fs?: FileSystem
}

function makeService(options: HarnessOptions = {}) {
  const fs = options.fs ?? new FileSystemOps({
    home: options.homeFn ?? (() => home),
    devOf: options.devOf,
  })
  const store = new MemoryGroupSpaceStore()
  const bridge = new MemoryWorkspaceBridge()
  const service = new GroupSpaceService({
    store,
    fs,
    bridge,
    config: options.config ?? {},
  })
  return { service, store, bridge, fs }
}

let root: string
let home: string
let alphaDir: string
let betaDir: string
let outsideDir: string

beforeEach(async () => {
  root = await makeTempDir()
  home = path.join(root, 'home')
  alphaDir = path.join(root, 'alpha')
  betaDir = path.join(root, 'beta')
  outsideDir = path.join(root, 'outside')
  await fsp.mkdir(home)
  await fsp.mkdir(alphaDir)
  await fsp.mkdir(betaDir)
  await fsp.mkdir(outsideDir)
})

afterEach(async () => {
  await fsp.rm(root, { recursive: true, force: true })
})

async function writeFile(file: string, text: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  await fsp.writeFile(file, text)
}

describe('GroupSpaceService.create', () => {
  it('creates groups with canonical paths, default name and auto default', async () => {
    const { service, store } = makeService()
    const alpha = await service.create(alphaDir)
    expect(alpha.path).toBe(alphaDir)
    expect(alpha.name).toBe('alpha')
    expect(alpha.archived).toBe(false)
    expect(store.getGlobal().defaultGroupSpaceId).toBe(alpha.id)

    const beta = await service.create(betaDir, '  贝塔  ')
    expect(beta.name).toBe('贝塔')
    expect(store.getGlobal().defaultGroupSpaceId).toBe(alpha.id)

    const snapshot = service.snapshot()
    expect(snapshot.groups).toHaveLength(2)
    expect(snapshot.groups.find(group => group.id === alpha.id)?.isDefault).toBe(true)
    expect(snapshot.groups.find(group => group.id === beta.id)?.isDefault).toBe(false)
    expect(snapshot.defaultGroupSpaceId).toBe(alpha.id)
  })

  it('canonicalizes symlinked directories through realpath', async () => {
    const link = path.join(root, 'link-to-alpha')
    await fsp.symlink(alphaDir, link, 'dir')
    const { service } = makeService()
    const record = await service.create(link)
    expect(record.path).toBe(alphaDir)
    expect(record.name).toBe('alpha')
  })

  it('expands ~ against the configured home directory', async () => {
    await fsp.mkdir(path.join(home, 'work'))
    const { service } = makeService({ homeFn: () => home })
    const record = await service.create('~/work')
    expect(record.path).toBe(path.join(home, 'work'))
  })

  it('rejects relative, missing, non-directory and blank-name inputs', async () => {
    const { service } = makeService()
    await expect(service.create('relative/path')).rejects.toMatchObject({ code: 'group-path-invalid', status: 400 })
    await expect(service.create(path.join(root, 'missing'))).rejects.toMatchObject({ code: 'group-path-invalid' })
    const file = path.join(root, 'file.txt')
    await writeFile(file, 'x')
    await expect(service.create(file)).rejects.toMatchObject({ code: 'group-path-invalid' })
    await expect(service.create(alphaDir, '   ')).rejects.toMatchObject({ code: 'invalid-request' })
  })

  it('rejects duplicate and ancestor/descendant conflicts', async () => {
    const { service } = makeService()
    await service.create(alphaDir)
    await expect(service.create(alphaDir)).rejects.toMatchObject({ code: 'group-path-conflict', status: 409 })
    await expect(service.create(root)).rejects.toMatchObject({ code: 'group-path-conflict' })
    const nested = path.join(alphaDir, 'nested')
    await fsp.mkdir(nested)
    await expect(service.create(nested)).rejects.toMatchObject({ code: 'group-path-conflict' })
  })

  it('serializes concurrent creates so only one wins', async () => {
    const { service } = makeService()
    const results = await Promise.allSettled([service.create(alphaDir), service.create(alphaDir)])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find(result => result.status === 'rejected')
    expect(rejected?.status).toBe('rejected')
    if (rejected?.status === 'rejected') {
      expect(rejected.reason).toMatchObject({ code: 'group-path-conflict' })
    }
    expect(service.list()).toHaveLength(1)
  })
})

describe('GroupSpaceService views and ownership', () => {
  it('assigns workspaces by ancestor prefix and computes counts', async () => {
    const { service, bridge } = makeService()
    const alpha = await service.create(alphaDir)
    const beta = await service.create(betaDir)
    await fsp.mkdir(path.join(alphaDir, 'w1'))
    await fsp.mkdir(path.join(alphaDir, 'w2'))
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1', 's2'])
    bridge.addWorkspace(path.join(alphaDir, 'w2'), 'W2', ['s3'])
    bridge.addWorkspace(outsideDir, 'Outside', ['s4'])

    const snapshot = service.snapshot()
    const alphaView = snapshot.groups.find(group => group.id === alpha.id)
    const betaView = snapshot.groups.find(group => group.id === beta.id)
    expect(alphaView?.workspaceCount).toBe(2)
    expect(alphaView?.sessionCount).toBe(3)
    expect(alphaView?.workspaces.map(workspace => workspace.title)).toEqual(['W1', 'W2'])
    expect(betaView?.workspaceCount).toBe(0)
    expect(betaView?.sessionCount).toBe(0)
    expect(service.resolveGroupByWorkspacePath(path.join(alphaDir, 'w1'))?.id).toBe(alpha.id)
    expect(service.resolveGroupByWorkspacePath(outsideDir)).toBeUndefined()

    await service.setArchived(alpha.id, true)
    expect(service.snapshot().groups.find(group => group.id === alpha.id)?.workspaceCount).toBe(2)
  })

  it('picks the longest ancestor prefix when records overlap', async () => {
    const { service, store, bridge } = makeService()
    const alpha = await service.create(alphaDir)
    const nested = path.join(alphaDir, 'w2')
    await fsp.mkdir(nested)
    store.records.set('nested-group', {
      id: 'nested-group',
      name: 'nested',
      path: nested,
      archived: false,
      createdAt: '2999-01-01T00:00:00.000Z',
      updatedAt: '2999-01-01T00:00:00.000Z',
    })
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1')
    bridge.addWorkspace(path.join(nested, 'deep'), 'Deep')
    const snapshot = service.snapshot()
    expect(snapshot.groups.find(group => group.id === 'nested-group')?.workspaceCount).toBe(1)
    expect(snapshot.groups.find(group => group.id === alpha.id)?.workspaceCount).toBe(1)
    expect(service.resolveGroupByWorkspacePath(path.join(nested, 'deep'))?.id).toBe('nested-group')
  })
})

describe('GroupSpaceService.createWorkspace', () => {
  it('creates the directory and registers a workspace with the given title', async () => {
    const { service, bridge } = makeService()
    const group = await service.create(alphaDir)
    const summary = await service.createWorkspace(group.id, 'w1', '  My Title  ')
    expect(summary.path).toBe(path.join(alphaDir, 'w1'))
    expect(summary.title).toBe('My Title')
    expect(await fsp.stat(path.join(alphaDir, 'w1')).then(s => s.isDirectory())).toBe(true)
    expect((await bridge.resolveByPath(path.join(alphaDir, 'w1')))?.title).toBe('My Title')
  })

  it('falls back to dirName when displayName is empty', async () => {
    const { service } = makeService()
    const group = await service.create(alphaDir)
    const summary = await service.createWorkspace(group.id, 'plain', '   ')
    expect(summary.title).toBe('plain')
  })

  it('rejects invalid directory names', async () => {
    const { service } = makeService()
    const group = await service.create(alphaDir)
    const invalid = ['', '.', '..', 'a/b', 'a\\b', 'bad\0name', 'tab\tname']
    for (const dirName of invalid) {
      await expect(service.createWorkspace(group.id, dirName, 'x')).rejects.toMatchObject({ code: 'workspace-name-invalid', status: 400 })
    }
  })

  it('reuses an existing directory and updates the title of an existing workspace', async () => {
    const { service, bridge } = makeService()
    const group = await service.create(alphaDir)
    await fsp.mkdir(path.join(alphaDir, 'w1'))
    const existing = bridge.addWorkspace(path.join(alphaDir, 'w1'), 'Old Title', ['s1'])
    const summary = await service.createWorkspace(group.id, 'w1', 'New Title')
    expect(summary.workspaceId).toBe(existing.workspaceId)
    expect(summary.title).toBe('New Title')
    expect(summary.sessionIds).toEqual(['s1'])
    expect(bridge.list()).toHaveLength(1)
  })

  it('rejects an existing file and a symlink escaping the group directory', async () => {
    const { service } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'afile'), 'x')
    await expect(service.createWorkspace(group.id, 'afile', 'x')).rejects.toMatchObject({ code: 'workspace-path-invalid' })

    await fsp.symlink(outsideDir, path.join(alphaDir, 'escape'), 'dir')
    await expect(service.createWorkspace(group.id, 'escape', 'x')).rejects.toMatchObject({ code: 'workspace-path-invalid' })
    expect((await service.createWorkspace(group.id, 'w9', 'W9')).title).toBe('W9')
  })

  it('reports group-not-found for an unknown group', async () => {
    const { service } = makeService()
    await expect(service.createWorkspace('missing', 'w1', 'W1')).rejects.toMatchObject({ code: 'group-not-found', status: 404 })
  })
})

describe('GroupSpaceService.move', () => {
  it('moves on the same disk, re-registers workspaces and updates the record and lastPicker', async () => {
    const { service, store, bridge } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'data')
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1', 's2'])
    await store.setGlobal({ defaultGroupSpaceId: group.id, lastPickerDirectory: path.join(alphaDir, 'sub') })
    const target = path.join(betaDir, 'moved')

    const result = await service.move(group.id, target)
    expect(result).toEqual({ from: alphaDir, to: target, crossDisk: false, affectedWorkspaces: 1, ungroupedSessions: 2 })
    expect(await fsp.readFile(path.join(target, 'w1', 'f.txt'), 'utf8')).toBe('data')
    await expect(fsp.stat(alphaDir)).rejects.toThrow()
    expect(store.getRecord(group.id)?.path).toBe(target)
    expect(store.getGlobal().lastPickerDirectory).toBe(path.join(target, 'sub'))
    expect(store.getGlobal().defaultGroupSpaceId).toBe(group.id)

    const newWorkspace = await bridge.resolveByPath(path.join(target, 'w1'))
    expect(newWorkspace?.title).toBe('W1')
    expect(await bridge.resolveByPath(path.join(alphaDir, 'w1'))).toBeUndefined()
    expect(bridge.list()).toHaveLength(1)
  })

  it('accepts an existing empty target directory', async () => {
    const { service, store } = makeService()
    const group = await service.create(alphaDir)
    const target = path.join(outsideDir, 'empty-target')
    await fsp.mkdir(target)
    const result = await service.move(group.id, target)
    expect(result.to).toBe(target)
    expect(store.getRecord(group.id)?.path).toBe(target)
    expect(await fsp.stat(target).then(s => s.isDirectory())).toBe(true)
  })

  it('rejects targets inside the source, equal to the source, or conflicting with paths', async () => {
    const { service } = makeService()
    const alpha = await service.create(alphaDir)
    await service.create(betaDir)

    await expect(service.move(alpha.id, path.join(alphaDir, 'inner'))).rejects.toMatchObject({ code: 'move-target-in-source', status: 400 })
    await expect(service.move(alpha.id, alphaDir)).rejects.toMatchObject({ code: 'move-target-in-source' })
    await expect(service.move(alpha.id, path.join(betaDir, 'sub'))).rejects.toMatchObject({ code: 'group-path-conflict', status: 409 })

    const nonEmpty = path.join(outsideDir, 'nonempty')
    await writeFile(path.join(nonEmpty, 'x.txt'), 'x')
    await expect(service.move(alpha.id, nonEmpty)).rejects.toMatchObject({ code: 'group-path-conflict' })

    const fileTarget = path.join(outsideDir, 'file-target')
    await writeFile(fileTarget, 'x')
    await expect(service.move(alpha.id, fileTarget)).rejects.toMatchObject({ code: 'group-path-conflict' })
  })

  it('requires confirmation for cross-disk moves and executes after confirmation', async () => {
    const { service, store, bridge } = makeService({
      devOf: async (p) => (p === alphaDir || p.startsWith(alphaDir + path.sep) ? 1 : 2),
    })
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'cross-disk-data')
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1', 's2'])
    const target = path.join(betaDir, 'moved-cross')

    await expect(service.move(group.id, target)).rejects.toMatchObject({
      code: 'cross-disk-confirm-required',
      status: 412,
      details: {
        from: alphaDir,
        to: target,
        crossDisk: true,
        affectedWorkspaces: 1,
        ungroupedSessions: 2,
      },
    })
    expect(await fsp.readFile(path.join(alphaDir, 'w1', 'f.txt'), 'utf8')).toBe('cross-disk-data')
    expect(store.getRecord(group.id)?.path).toBe(alphaDir)
    expect(bridge.list()).toHaveLength(1)

    const result = await service.move(group.id, target, true)
    expect(result.crossDisk).toBe(true)
    expect(await fsp.readFile(path.join(target, 'w1', 'f.txt'), 'utf8')).toBe('cross-disk-data')
    await expect(fsp.stat(alphaDir)).rejects.toThrow()
    expect(store.getRecord(group.id)?.path).toBe(target)
    expect((await bridge.resolveByPath(path.join(target, 'w1')))?.title).toBe('W1')
  })

  it('rolls back the record and keeps the source when the filesystem move fails', async () => {
    class FailingMoveFs extends FileSystemOps {
      override async moveDirectory(_src: string, _dst: string, _crossDisk: boolean): Promise<void> {
        throw new Error('simulated move failure')
      }
    }
    const fs = new FailingMoveFs({ home: () => home })
    const { service, store, bridge } = makeService({ fs })
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'precious')
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1'])
    const target = path.join(betaDir, 'will-fail')

    await expect(service.move(group.id, target)).rejects.toMatchObject({ code: 'internal-error', status: 500 })
    expect(store.getRecord(group.id)?.path).toBe(alphaDir)
    expect(await fsp.readFile(path.join(alphaDir, 'w1', 'f.txt'), 'utf8')).toBe('precious')
    expect((await bridge.resolveByPath(path.join(alphaDir, 'w1')))?.title).toBe('W1')
    expect(await fsp.stat(target).catch(() => null)).toBeNull()
  })

  it('rolls back directory and workspace registrations when re-registration fails', async () => {
    const { service, store, bridge } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'precious')
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1'])
    const target = path.join(betaDir, 'moved-rollback')
    bridge.createFailures.add(path.join(target, 'w1'))

    await expect(service.move(group.id, target)).rejects.toMatchObject({ code: 'internal-error' })
    expect(store.getRecord(group.id)?.path).toBe(alphaDir)
    expect(await fsp.readFile(path.join(alphaDir, 'w1', 'f.txt'), 'utf8')).toBe('precious')
    expect(await fsp.stat(target).catch(() => null)).toBeNull()
    expect((await bridge.resolveByPath(path.join(alphaDir, 'w1')))?.title).toBe('W1')
    expect(await bridge.resolveByPath(path.join(target, 'w1'))).toBeUndefined()
  })
})

describe('GroupSpaceService.remove', () => {
  it('keeps sessions ungrouped and leaves files on disk', async () => {
    const { service, store, bridge } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'data')
    await fsp.mkdir(path.join(alphaDir, 'w2'))
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1', 's2'])
    bridge.addWorkspace(path.join(alphaDir, 'w2'), 'W2', ['s3'])

    const result = await service.remove(group.id, 'keep-ungrouped')
    expect(result).toEqual({ id: group.id, deletedSessions: 0, keptUngroupedSessions: 3 })
    expect(store.getRecord(group.id)).toBeUndefined()
    expect(bridge.list()).toHaveLength(0)
    expect(bridge.archivedSessions).toEqual([])
    expect(await fsp.stat(alphaDir).then(s => s.isDirectory())).toBe(true)
    expect(await fsp.readFile(path.join(alphaDir, 'w1', 'f.txt'), 'utf8')).toBe('data')
    expect(store.getGlobal().defaultGroupSpaceId).toBeUndefined()
  })

  it('archives sessions, continues past failures and deletes registrations', async () => {
    const { service, store, bridge } = makeService()
    const group = await service.create(alphaDir)
    await fsp.mkdir(path.join(alphaDir, 'w1'))
    await fsp.mkdir(path.join(alphaDir, 'w2'))
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1', 's2'])
    bridge.addWorkspace(path.join(alphaDir, 'w2'), 'W2', ['s3'])
    bridge.archiveFailures.add('s2')

    const result = await service.remove(group.id, 'delete-sessions')
    expect(result).toEqual({ id: group.id, deletedSessions: 2, keptUngroupedSessions: 0 })
    expect(bridge.archivedSessions.sort()).toEqual(['s1', 's3'])
    expect(bridge.list()).toHaveLength(0)
    expect(store.getRecord(group.id)).toBeUndefined()
    expect(await fsp.stat(alphaDir).then(s => s.isDirectory())).toBe(true)
  })

  it('rejects unknown ids and invalid modes', async () => {
    const { service } = makeService()
    const group = await service.create(alphaDir)
    await expect(service.remove('missing', 'keep-ungrouped')).rejects.toMatchObject({ code: 'group-not-found' })
    await expect(service.remove(group.id, 'bogus' as 'keep-ungrouped')).rejects.toMatchObject({ code: 'invalid-request' })
  })
})

describe('GroupSpaceService.delete', () => {
  it('requires confirm=true before touching anything', async () => {
    const { service, store } = makeService()
    const group = await service.create(alphaDir)
    await expect(service.delete(group.id)).rejects.toMatchObject({ code: 'confirm-required', status: 412 })
    await expect(service.delete(group.id, false)).rejects.toMatchObject({ code: 'confirm-required' })
    expect(store.getRecord(group.id)).toBeDefined()
    expect(await fsp.stat(alphaDir).then(s => s.isDirectory())).toBe(true)
  })

  it('refuses to delete the root directory or the home directory', async () => {
    const { service, store } = makeService()
    const homeGroup = await service.create(home)
    await expect(service.delete(homeGroup.id, true)).rejects.toMatchObject({ code: 'invalid-request', status: 400 })
    expect(store.getRecord(homeGroup.id)).toBeDefined()
    expect(await fsp.stat(home).then(s => s.isDirectory())).toBe(true)

    store.records.set('root-group', {
      id: 'root-group', name: 'root', path: '/', archived: false,
      createdAt: '2000-01-01T00:00:00.000Z', updatedAt: '2000-01-01T00:00:00.000Z',
    })
    await expect(service.delete('root-group', true)).rejects.toMatchObject({ code: 'invalid-request' })
    expect(store.records.get('root-group')).toBeDefined()
  })

  it('archives sessions, removes registrations, deletes the directory and clears global pointers', async () => {
    const { service, store, bridge } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'data')
    await fsp.mkdir(path.join(alphaDir, 'w2'))
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1', 's2'])
    bridge.addWorkspace(path.join(alphaDir, 'w2'), 'W2', ['s3'])
    await store.setGlobal({ defaultGroupSpaceId: group.id, lastPickerDirectory: path.join(alphaDir, 'w1') })
    bridge.archiveFailures.add('s3')

    const result = await service.delete(group.id, true)
    expect(result).toEqual({ id: group.id, deletedSessions: 2, deletedPath: alphaDir })
    expect(bridge.archivedSessions.sort()).toEqual(['s1', 's2'])
    expect(bridge.list()).toHaveLength(0)
    expect(store.getRecord(group.id)).toBeUndefined()
    expect(await fsp.stat(alphaDir).catch(() => null)).toBeNull()
    expect(store.getGlobal().defaultGroupSpaceId).toBeUndefined()
    expect(store.getGlobal().lastPickerDirectory).toBeUndefined()
  })
})

describe('GroupSpaceService.batch', () => {
  it('enforces batchOperationLimit', async () => {
    const { service } = makeService({ config: { batchOperationLimit: 2 } })
    const a = await service.create(alphaDir)
    const b = await service.create(betaDir)
    await fsp.mkdir(path.join(outsideDir, 'g3'))
    const c = await service.create(path.join(outsideDir, 'g3'))
    await expect(service.batch('archive', [a.id, b.id, c.id])).rejects.toMatchObject({
      code: 'batch-limit-exceeded',
      status: 400,
      details: { limit: 2, count: 3 },
    })
  })

  it('requires confirmation for batch remove and delete', async () => {
    const { service, store } = makeService()
    const group = await service.create(alphaDir)
    await expect(service.batch('remove', [group.id], { mode: 'keep-ungrouped' })).rejects.toMatchObject({ code: 'confirm-required', status: 412 })
    await expect(service.batch('delete', [group.id])).rejects.toMatchObject({ code: 'confirm-required', status: 412 })
    expect(store.getRecord(group.id)).toBeDefined()
    expect(await fsp.stat(alphaDir).then(s => s.isDirectory())).toBe(true)
  })

  it('archives and unarchives every id', async () => {
    const { service } = makeService()
    const a = await service.create(alphaDir)
    const b = await service.create(betaDir)
    const archived = await service.batch('archive', [a.id, b.id])
    expect(archived).toEqual({ op: 'archive', succeeded: [a.id, b.id], failed: [] })
    expect(service.get(a.id)?.archived).toBe(true)
    expect(service.get(b.id)?.archived).toBe(true)

    const unarchived = await service.batch('unarchive', [a.id, b.id])
    expect(unarchived.succeeded).toEqual([a.id, b.id])
    expect(service.get(a.id)?.archived).toBe(false)
  })

  it('collects per-item failures without aborting the batch', async () => {
    const { service, store, bridge } = makeService()
    const group = await service.create(alphaDir)
    await fsp.mkdir(path.join(alphaDir, 'w1'))
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1'])

    const result = await service.batch('remove', [group.id, 'missing'], { mode: 'keep-ungrouped', confirm: true })
    expect(result.op).toBe('remove')
    expect(result.succeeded).toEqual([group.id])
    expect(result.failed).toEqual([{ id: 'missing', code: 'group-not-found', message: '组空间不存在: missing' }])
    expect(store.getRecord(group.id)).toBeUndefined()
  })

  it('deletes directories for batch delete with confirmation', async () => {
    const { service, store } = makeService()
    const group = await service.create(alphaDir)
    const result = await service.batch('delete', [group.id], { confirm: true })
    expect(result.succeeded).toEqual([group.id])
    expect(result.failed).toEqual([])
    expect(store.getRecord(group.id)).toBeUndefined()
    expect(await fsp.stat(alphaDir).catch(() => null)).toBeNull()
  })

  it('requires a remove mode for batch remove', async () => {
    const { service } = makeService()
    const group = await service.create(alphaDir)
    await expect(service.batch('remove', [group.id], { confirm: true })).rejects.toMatchObject({ code: 'invalid-request' })
  })
})

describe('GroupSpaceService rename / archive / default / subscribe', () => {
  it('renames with trimming, toggles archived, and switches the default', async () => {
    const { service } = makeService()
    const alpha = await service.create(alphaDir)
    const renamed = await service.rename(alpha.id, '  新名字  ')
    expect(renamed.name).toBe('新名字')
    await expect(service.rename(alpha.id, '   ')).rejects.toMatchObject({ code: 'invalid-request', status: 400 })
    await expect(service.rename('missing', 'x')).rejects.toMatchObject({ code: 'group-not-found', status: 404 })

    const archived = await service.setArchived(alpha.id, true)
    expect(archived.archived).toBe(true)
    expect(service.list({ includeArchived: false })).toHaveLength(0)
    expect(service.list()).toHaveLength(1)

    const beta = await service.create(betaDir)
    expect(service.getDefault()?.id).toBe(alpha.id)
    await service.setDefault(beta.id)
    expect(service.getDefault()?.id).toBe(beta.id)
    expect(service.snapshot().groups.find(group => group.id === beta.id)?.isDefault).toBe(true)
    await expect(service.setDefault('missing')).rejects.toMatchObject({ code: 'group-not-found' })
  })

  it('notifies subscribers on writes and stops after unsubscribe', async () => {
    const { service } = makeService()
    let calls = 0
    const listener = () => { calls += 1 }
    const unsubscribe = service.subscribe(listener)
    const alpha = await service.create(alphaDir)
    expect(calls).toBeGreaterThan(0)
    const before = calls
    await service.rename(alpha.id, 'X')
    expect(calls).toBeGreaterThan(before)
    unsubscribe()
    const after = calls
    await service.rename(alpha.id, 'Y')
    expect(calls).toBe(after)
  })
})

describe('GroupSpaceService picker', () => {
  it('lists directories from the default or explicit path and remembers the last directory', async () => {
    const { service, store } = makeService({
      config: { defaultPickerDirectory: root, rememberLastPickerDirectory: true },
    })
    await fsp.mkdir(path.join(root, 'd1'))
    await fsp.mkdir(path.join(root, 'd2'))
    await writeFile(path.join(root, 'note.txt'), 'x')

    const listing = await service.pickerList()
    expect(listing.path).toBe(root)
    expect(listing.entries.map(entry => entry.name)).toEqual(expect.arrayContaining(['alpha', 'beta', 'd1', 'd2', 'home', 'outside']))
    expect(listing.entries.some(entry => entry.name === 'note.txt')).toBe(false)
    expect(store.getGlobal().lastPickerDirectory).toBe(root)

    const explicit = await service.pickerList(path.join(root, 'd2'))
    expect(explicit.path).toBe(path.join(root, 'd2'))
    expect(store.getGlobal().lastPickerDirectory).toBe(path.join(root, 'd2'))
    await expect(service.pickerList(path.join(root, 'missing'))).rejects.toMatchObject({ code: 'group-path-invalid', status: 400 })
  })

  it('falls back to the configured default when lastPickerDirectory is stale', async () => {
    const { service, store } = makeService({
      config: { defaultPickerDirectory: root, rememberLastPickerDirectory: true },
    })
    await store.setGlobal({ lastPickerDirectory: path.join(root, 'stale-missing') })
    const listing = await service.pickerList()
    expect(listing.path).toBe(root)
  })

  it('creates picker directories and rejects invalid or existing names', async () => {
    const { service } = makeService()
    const created = await service.pickerMkdir(root, 'newdir')
    expect(created.path).toBe(path.join(root, 'newdir'))
    expect(await fsp.stat(created.path).then(s => s.isDirectory())).toBe(true)
    await expect(service.pickerMkdir(root, 'newdir')).rejects.toMatchObject({ code: 'group-path-conflict', status: 409 })
    await expect(service.pickerMkdir(root, 'bad/name')).rejects.toMatchObject({ code: 'workspace-name-invalid', status: 400 })
    await expect(service.pickerMkdir(path.join(root, 'missing'), 'x')).rejects.toMatchObject({ code: 'group-path-invalid' })
  })
})
