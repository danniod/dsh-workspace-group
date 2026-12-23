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
  fs?: FileSystem
}

interface CodedError {
  code?: unknown
  status?: unknown
  details?: unknown
  message?: unknown
}

let root: string
let home: string
let alphaDir: string
let betaDir: string
let outsideDir: string

beforeEach(async () => {
  root = await makeTempDir('wg-accept-')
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

function makeService(options: HarnessOptions = {}) {
  const fs = options.fs ?? new FileSystemOps({ home: () => home, devOf: options.devOf })
  const store = new MemoryGroupSpaceStore()
  const bridge = new MemoryWorkspaceBridge()
  const service = new GroupSpaceService({ store, fs, bridge, config: options.config ?? {} })
  return { service, store, bridge, fs }
}

async function writeFile(file: string, text: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  await fsp.writeFile(file, text)
}

async function exists(target: string): Promise<boolean> {
  try {
    await fsp.stat(target)
    return true
  } catch {
    return false
  }
}

async function captureError(promise: Promise<unknown>): Promise<CodedError> {
  try {
    await promise
  } catch (error) {
    return error as CodedError
  }
  throw new Error('expected promise to reject')
}

describe('验收 · 路径校验与组空间创建', () => {
  it('拒绝相对路径、缺失目录、文件、断裂链接与空路径；尾斜杠与 ~ 规范化', async () => {
    const { service } = makeService()
    const file = path.join(root, 'plain.txt')
    await fsp.writeFile(file, 'x')
    const broken = path.join(root, 'broken-link')
    await fsp.symlink(path.join(root, 'missing-target'), broken)
    const fileLink = path.join(root, 'file-link')
    await fsp.symlink(file, fileLink)

    await expect(service.create('')).rejects.toMatchObject({ code: 'invalid-request', status: 400 })
    for (const candidate of ['relative/path', path.join(root, 'missing'), file, broken, fileLink, '~other/work']) {
      await expect(service.create(candidate)).rejects.toMatchObject({ code: 'group-path-invalid', status: 400 })
    }

    const trailing = await service.create(alphaDir + path.sep)
    expect(trailing.path).toBe(alphaDir)
    expect(trailing.name).toBe('alpha')

    const homeRecord = await service.create('~/')
    expect(homeRecord.path).toBe(home)
    expect(homeRecord.name).toBe('home')
  })

  it('realpath 规范化消解符号链接；双向祖先冲突并给出 details，兄弟目录不误判', async () => {
    const { service, store } = makeService()
    const alphaLink = path.join(root, 'alpha-link')
    await fsp.symlink(alphaDir, alphaLink, 'dir')
    const alpha = await service.create(alphaLink)
    expect(alpha.path).toBe(alphaDir)

    const siblingDir = path.join(root, 'alpha-sibling')
    await fsp.mkdir(siblingDir)
    const sibling = await service.create(siblingDir)
    expect(sibling.path).toBe(siblingDir)

    const nested = path.join(alphaDir, 'nested')
    await fsp.mkdir(nested)
    const nestedLink = path.join(root, 'nested-link')
    await fsp.symlink(nested, nestedLink, 'dir')
    await expect(service.create(nestedLink)).rejects.toMatchObject({
      code: 'group-path-conflict',
      status: 409,
      details: { path: nested, conflictWith: alpha.id, conflictPath: alphaDir },
    })
    await expect(service.create(root)).rejects.toMatchObject({
      code: 'group-path-conflict',
      status: 409,
      details: { path: root, conflictWith: alpha.id, conflictPath: alphaDir },
    })
    await expect(service.create(alphaLink)).rejects.toMatchObject({ code: 'group-path-conflict', status: 409 })
    expect(store.listRecords()).toHaveLength(2)
  })
})

describe('验收 · createWorkspace', () => {
  it('拒绝非法目录名且磁盘与登记零副作用', async () => {
    const { service, bridge } = makeService()
    const group = await service.create(alphaDir)
    const invalid = ['', '.', '..', '/', 'a/b', 'a\\b', 'bad\0name', 'line\nbreak', 'tab\tname', 'del\u007f']
    for (const dirName of invalid) {
      await expect(service.createWorkspace(group.id, dirName, 'X')).rejects.toMatchObject({
        code: 'workspace-name-invalid',
        status: 400,
      })
    }
    expect(await fsp.readdir(alphaDir)).toEqual([])
    expect(bridge.list()).toEqual([])
  })

  it('应拒绝前后空白与纯空白目录名', async () => {
    const { service } = makeService()
    const group = await service.create(alphaDir)
    for (const dirName of [' padded ', '   ']) {
      await expect(service.createWorkspace(group.id, dirName, 'X')).rejects.toMatchObject({
        code: 'workspace-name-invalid',
      })
    }
  })

  it('displayName 未提供或为空白时回退目录名，非空时去除首尾空白', async () => {
    const { service, bridge } = makeService()
    const group = await service.create(alphaDir)
    const plain = await service.createWorkspace(group.id, 'plain')
    expect(plain.path).toBe(path.join(alphaDir, 'plain'))
    expect(plain.title).toBe('plain')

    const blank = await service.createWorkspace(group.id, 'blank', '   ')
    expect(blank.title).toBe('blank')

    const spaced = await service.createWorkspace(group.id, 'spaced', '  标题  ')
    expect(spaced.title).toBe('标题')

    expect(bridge.list().map(workspace => workspace.title).sort()).toEqual(['blank', 'plain', '标题'].sort())
  })

  it('复用已存在目录与工作区登记：保留内容与会话、不重复登记、标题同步更新', async () => {
    const { service, bridge } = makeService()
    const group = await service.create(alphaDir)
    const w1 = path.join(alphaDir, 'w1')
    await fsp.mkdir(w1)
    await writeFile(path.join(w1, 'keep.txt'), 'keep')

    const first = await service.createWorkspace(group.id, 'w1', 'First')
    expect(first.title).toBe('First')
    const internal = bridge.workspaces.get(first.workspaceId)
    expect(internal).toBeDefined()
    internal?.sessionIds.push('s1')

    const second = await service.createWorkspace(group.id, 'w1', 'Second')
    expect(second.workspaceId).toBe(first.workspaceId)
    expect(second.title).toBe('Second')
    expect(second.sessionIds).toEqual(['s1'])

    const third = await service.createWorkspace(group.id, 'w1', 'Second')
    expect(third.workspaceId).toBe(first.workspaceId)
    expect(third.title).toBe('Second')
    expect(await fsp.readFile(path.join(w1, 'keep.txt'), 'utf8')).toBe('keep')
    expect(bridge.list()).toHaveLength(1)
  })

  it('组空间目录缺失或变成文件时拒绝创建工作区且不登记', async () => {
    const { service, bridge } = makeService()
    const missingGroup = await service.create(alphaDir)
    await fsp.rm(alphaDir, { recursive: true, force: true })
    await expect(service.createWorkspace(missingGroup.id, 'w1', 'W1')).rejects.toMatchObject({
      code: 'group-path-invalid',
      status: 400,
    })

    const fileGroup = await service.create(betaDir)
    await fsp.rm(betaDir, { recursive: true, force: true })
    await fsp.writeFile(betaDir, 'not a directory')
    await expect(service.createWorkspace(fileGroup.id, 'w1', 'W1')).rejects.toMatchObject({
      code: 'group-path-invalid',
      status: 400,
    })
    expect(bridge.list()).toEqual([])
  })

  it('工作区目录经符号链接逃逸组空间时拒绝且不登记、不污染目标目录', async () => {
    const { service, bridge } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(outsideDir, 'secret.txt'), 'secret')
    await fsp.symlink(outsideDir, path.join(alphaDir, 'escape'), 'dir')

    await expect(service.createWorkspace(group.id, 'escape', 'Escape')).rejects.toMatchObject({
      code: 'workspace-path-invalid',
      status: 400,
    })
    expect(bridge.list()).toEqual([])
    expect(await fsp.readdir(outsideDir)).toEqual(['secret.txt'])
  })

  it('组目录被替换为外部符号链接时，拒绝前不应在组外留下新建目录', async () => {
    const { service } = makeService()
    const group = await service.create(alphaDir)
    await fsp.rm(alphaDir, { recursive: true, force: true })
    await fsp.symlink(outsideDir, alphaDir, 'dir')

    await expect(service.createWorkspace(group.id, 'leaked', 'Leaked')).rejects.toMatchObject({
      code: 'workspace-path-invalid',
    })
    expect(await fsp.readdir(outsideDir)).toEqual([])
  })
})

describe('验收 · move', () => {
  it('跨盘移动未确认返回 412 与完整 details，且零副作用', async () => {
    const { service, store, bridge } = makeService({
      devOf: async p => (p === alphaDir || p.startsWith(alphaDir + path.sep) ? 1 : 2),
    })
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'data')
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1', 's2'])
    await store.setGlobal({ defaultGroupSpaceId: group.id, lastPickerDirectory: path.join(alphaDir, 'w1') })

    const recordBefore = structuredClone(store.getRecord(group.id))
    const globalBefore = structuredClone(store.getGlobal())
    const bridgeBefore = bridge.list()
    const target = path.join(outsideDir, 'moved')

    const error = await captureError(service.move(group.id, target))
    expect(error.code).toBe('cross-disk-confirm-required')
    expect(error.status).toBe(412)
    expect(error.details).toEqual({
      from: alphaDir,
      to: target,
      crossDisk: true,
      affectedWorkspaces: 1,
      ungroupedSessions: 2,
    })
    expect(await exists(target)).toBe(false)
    expect(await fsp.readFile(path.join(alphaDir, 'w1', 'f.txt'), 'utf8')).toBe('data')
    expect(store.getRecord(group.id)).toEqual(recordBefore)
    expect(store.getGlobal()).toEqual(globalBefore)
    expect(bridge.list()).toEqual(bridgeBefore)
  })

  it('同盘移动成功：多工作区（含组根）重新登记、内容完整迁移、旧会话计入未分组', async () => {
    const { service, store, bridge } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'rootfile.txt'), 'root')
    await writeFile(path.join(alphaDir, 'w1', 'nested', 'f.txt'), 'deep')
    await fsp.mkdir(path.join(alphaDir, 'empty-sub'))
    const rootWorkspace = bridge.addWorkspace(alphaDir, 'Root', ['rs'])
    const nestedWorkspace = bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1', 's2'])

    const target = path.join(outsideDir, 'relocated')
    const result = await service.move(group.id, target)
    expect(result).toEqual({
      from: alphaDir,
      to: target,
      crossDisk: false,
      affectedWorkspaces: 2,
      ungroupedSessions: 3,
    })
    expect(store.getRecord(group.id)?.path).toBe(target)
    expect(await exists(alphaDir)).toBe(false)
    expect(await fsp.readFile(path.join(target, 'rootfile.txt'), 'utf8')).toBe('root')
    expect(await fsp.readFile(path.join(target, 'w1', 'nested', 'f.txt'), 'utf8')).toBe('deep')
    expect(await fsp.stat(path.join(target, 'empty-sub')).then(stat => stat.isDirectory())).toBe(true)

    const after = bridge.list()
    expect(after).toHaveLength(2)
    const atRoot = after.find(workspace => workspace.path === target)
    const atChild = after.find(workspace => workspace.path === path.join(target, 'w1'))
    expect(atRoot?.title).toBe('Root')
    expect(atChild?.title).toBe('W1')
    expect(atRoot?.sessionIds).toEqual([])
    expect(atChild?.sessionIds).toEqual([])
    const oldIds = new Set([rootWorkspace.workspaceId, nestedWorkspace.workspaceId])
    expect(after.some(workspace => oldIds.has(workspace.workspaceId))).toBe(false)
  })

  it('移动到源本身、源内子目录或经符号链接指向源的路径被拒绝且零副作用', async () => {
    const { service, store, bridge } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'keep')
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1'])
    const alias = path.join(root, 'alpha-alias')
    await fsp.symlink(alphaDir, alias, 'dir')

    for (const target of [alphaDir, path.join(alphaDir, 'inner'), alias, path.join(alias, 'inner')]) {
      await expect(service.move(group.id, target)).rejects.toMatchObject({
        code: 'move-target-in-source',
        status: 400,
      })
    }
    expect(await fsp.readFile(path.join(alphaDir, 'w1', 'f.txt'), 'utf8')).toBe('keep')
    expect(await exists(path.join(alphaDir, 'inner'))).toBe(false)
    expect(store.getRecord(group.id)?.path).toBe(alphaDir)
    expect(bridge.list()).toHaveLength(1)
  })

  it('目标为非空目录、文件、已有组空间或其祖先时拒绝移动', async () => {
    const { service, store } = makeService()
    const alpha = await service.create(alphaDir)
    await service.create(betaDir)
    const nonEmpty = path.join(outsideDir, 'nonempty')
    await writeFile(path.join(nonEmpty, 'x.txt'), 'x')
    const fileTarget = path.join(outsideDir, 'target-file')
    await writeFile(fileTarget, 'x')

    for (const target of [nonEmpty, fileTarget, betaDir, path.join(betaDir, 'child'), root]) {
      await expect(service.move(alpha.id, target)).rejects.toMatchObject({
        code: 'group-path-conflict',
        status: 409,
      })
    }
    expect(store.getRecord(alpha.id)?.path).toBe(alphaDir)
    expect(await exists(alphaDir)).toBe(true)
    expect(await exists(path.join(betaDir, 'child'))).toBe(false)
  })

  it('目标为已存在空目录时成功迁移内容并更新记录', async () => {
    const { service, store } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'a.txt'), 'a')
    const emptyTarget = path.join(outsideDir, 'empty-target')
    await fsp.mkdir(emptyTarget)

    const result = await service.move(group.id, emptyTarget)
    expect(result.to).toBe(emptyTarget)
    expect(store.getRecord(group.id)?.path).toBe(emptyTarget)
    expect(await fsp.readFile(path.join(emptyTarget, 'a.txt'), 'utf8')).toBe('a')
    expect(await exists(alphaDir)).toBe(false)
  })

  it('移动回滚：第二个工作区重登记失败后目录回原位、旧登记恢复、全局状态不变', async () => {
    const { service, store, bridge } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'one')
    await writeFile(path.join(alphaDir, 'w2', 'g.txt'), 'two')
    await store.setGlobal({ defaultGroupSpaceId: group.id, lastPickerDirectory: path.join(alphaDir, 'w1') })
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1'])
    bridge.addWorkspace(path.join(alphaDir, 'w2'), 'W2', ['s2'])

    const target = path.join(outsideDir, 'rollback-target')
    bridge.createFailures.add(path.join(target, 'w2'))
    await expect(service.move(group.id, target)).rejects.toMatchObject({ code: 'internal-error', status: 500 })

    expect(store.getRecord(group.id)?.path).toBe(alphaDir)
    expect(store.getGlobal()).toEqual({
      defaultGroupSpaceId: group.id,
      lastPickerDirectory: path.join(alphaDir, 'w1'),
    })
    expect(await fsp.readFile(path.join(alphaDir, 'w1', 'f.txt'), 'utf8')).toBe('one')
    expect(await fsp.readFile(path.join(alphaDir, 'w2', 'g.txt'), 'utf8')).toBe('two')
    expect(await exists(target)).toBe(false)
    const restored = bridge.list().sort((a, b) => a.path.localeCompare(b.path))
    expect(restored.map(workspace => ({ path: workspace.path, title: workspace.title }))).toEqual([
      { path: path.join(alphaDir, 'w1'), title: 'W1' },
      { path: path.join(alphaDir, 'w2'), title: 'W2' },
    ])
  })
})

describe('验收 · remove', () => {
  it('两种模式：keep-ungrouped 不归档，delete-sessions 归档；均不删除磁盘文件并维护默认', async () => {
    const { service, store, bridge } = makeService()
    const alpha = await service.create(alphaDir)
    const beta = await service.create(betaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'a')
    await writeFile(path.join(betaDir, 'w2', 'g.txt'), 'b')
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['a1', 'a2'])
    bridge.addWorkspace(path.join(betaDir, 'w2'), 'W2', ['b1'])

    const kept = await service.remove(beta.id, 'keep-ungrouped')
    expect(kept).toEqual({ id: beta.id, deletedSessions: 0, keptUngroupedSessions: 1 })
    expect(bridge.archivedSessions).toEqual([])
    expect(store.getGlobal().defaultGroupSpaceId).toBe(alpha.id)
    expect(store.getRecord(beta.id)).toBeUndefined()
    expect(await fsp.readFile(path.join(betaDir, 'w2', 'g.txt'), 'utf8')).toBe('b')

    const removed = await service.remove(alpha.id, 'delete-sessions')
    expect(removed).toEqual({ id: alpha.id, deletedSessions: 2, keptUngroupedSessions: 0 })
    expect([...bridge.archivedSessions].sort()).toEqual(['a1', 'a2'])
    expect(store.getGlobal().defaultGroupSpaceId).toBeUndefined()
    expect(await fsp.readFile(path.join(alphaDir, 'w1', 'f.txt'), 'utf8')).toBe('a')
    expect(bridge.list()).toEqual([])
  })
})

describe('验收 · delete', () => {
  it('未确认返回 412，且不归档会话、不删登记与磁盘文件', async () => {
    const { service, store, bridge } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'keep')
    const workspace = bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1'])
    const recordBefore = structuredClone(store.getRecord(group.id))
    const globalBefore = structuredClone(store.getGlobal())

    await expect(service.delete(group.id)).rejects.toMatchObject({ code: 'confirm-required', status: 412 })
    await expect(service.delete(group.id, false)).rejects.toMatchObject({ code: 'confirm-required', status: 412 })

    expect(store.getRecord(group.id)).toEqual(recordBefore)
    expect(store.getGlobal()).toEqual(globalBefore)
    expect(await fsp.readFile(path.join(alphaDir, 'w1', 'f.txt'), 'utf8')).toBe('keep')
    expect(bridge.archivedSessions).toEqual([])
    expect(bridge.list()).toEqual([workspace])
  })

  it('护栏：拒绝 home、根目录、home 祖先与指向 home 的符号链接，home 内子目录可删', async () => {
    const { service, store } = makeService()
    const work = path.join(home, 'work')
    await fsp.mkdir(work)
    await writeFile(path.join(work, 'notes.txt'), 'notes')
    const workGroup = await service.create(work)
    expect(await service.delete(workGroup.id, true)).toEqual({
      id: workGroup.id,
      deletedSessions: 0,
      deletedPath: work,
    })
    expect(await exists(work)).toBe(false)
    expect(await exists(home)).toBe(true)

    const homeLink = path.join(root, 'home-link')
    await fsp.symlink(home, homeLink, 'dir')
    const homeGroup = await service.create(homeLink)
    expect(homeGroup.path).toBe(home)
    await expect(service.delete(homeGroup.id, true)).rejects.toMatchObject({
      code: 'invalid-request',
      status: 400,
    })
    expect(store.getRecord(homeGroup.id)).toBeDefined()
    expect(await exists(home)).toBe(true)
    expect(await exists(homeLink)).toBe(true)

    for (const [id, target] of [['ancestor-of-home', root], ['fs-root', '/']] as const) {
      store.records.set(id, {
        id,
        name: id,
        path: target,
        archived: false,
        createdAt: '2000-01-01T00:00:00.000Z',
        updatedAt: '2000-01-01T00:00:00.000Z',
      })
      await expect(service.delete(id, true)).rejects.toMatchObject({
        code: 'invalid-request',
        status: 400,
      })
      expect(store.records.get(id)).toBeDefined()
      store.records.delete(id)
    }
  })

  it('确认后归档会话、删除嵌套目录与登记，并清理默认与组内最近目录', async () => {
    const { service, store, bridge } = makeService()
    const alpha = await service.create(alphaDir)
    const beta = await service.create(betaDir)
    await writeFile(path.join(alphaDir, 'w1', 'deep', 'f.txt'), 'data')
    await writeFile(path.join(betaDir, 'keep.txt'), 'keep')
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1', 's2'])
    bridge.archiveFailures.add('s2')
    await store.setGlobal({ defaultGroupSpaceId: alpha.id, lastPickerDirectory: path.join(alphaDir, 'w1') })

    const result = await service.delete(alpha.id, true)
    expect(result).toEqual({ id: alpha.id, deletedSessions: 1, deletedPath: alphaDir })
    expect(bridge.archivedSessions).toEqual(['s1'])
    expect(bridge.list()).toEqual([])
    expect(store.getRecord(alpha.id)).toBeUndefined()
    expect(store.getRecord(beta.id)).toBeDefined()
    expect(store.getGlobal().defaultGroupSpaceId).toBeUndefined()
    expect(store.getGlobal().lastPickerDirectory).toBeUndefined()
    expect(await exists(alphaDir)).toBe(false)
    expect(await fsp.readFile(path.join(betaDir, 'keep.txt'), 'utf8')).toBe('keep')
    expect(service.snapshot().groups.map(group => group.id)).toEqual([beta.id])
  })

  it('删除非默认组空间保留其他默认与组外最近目录', async () => {
    const { service, store } = makeService()
    const alpha = await service.create(alphaDir)
    const beta = await service.create(betaDir)
    await store.setGlobal({ defaultGroupSpaceId: beta.id, lastPickerDirectory: outsideDir })
    await service.delete(alpha.id, true)
    expect(store.getGlobal()).toEqual({ defaultGroupSpaceId: beta.id, lastPickerDirectory: outsideDir })
    expect(store.getRecord(beta.id)).toBeDefined()
    expect(await exists(alphaDir)).toBe(false)
    expect(await exists(betaDir)).toBe(true)
  })

  it('目录已缺失时仍清理登记与全局指针', async () => {
    const { service, store } = makeService()
    const group = await service.create(alphaDir)
    await fsp.rm(alphaDir, { recursive: true, force: true })
    await store.setGlobal({ defaultGroupSpaceId: group.id, lastPickerDirectory: path.join(alphaDir, 'gone') })

    const result = await service.delete(group.id, true)
    expect(result).toEqual({ id: group.id, deletedSessions: 0, deletedPath: alphaDir })
    expect(store.getRecord(group.id)).toBeUndefined()
    expect(store.getGlobal().defaultGroupSpaceId).toBeUndefined()
    expect(store.getGlobal().lastPickerDirectory).toBeUndefined()
    expect(service.snapshot().groups).toEqual([])
  })
})

describe('验收 · batch', () => {
  it('上限边界：等于上限通过，超过上限返回 400 且零副作用', async () => {
    const gammaDir = path.join(outsideDir, 'gamma')
    await fsp.mkdir(gammaDir)
    const { service } = makeService({ config: { batchOperationLimit: 2 } })
    const a = await service.create(alphaDir)
    const b = await service.create(betaDir)
    const c = await service.create(gammaDir)

    const exact = await service.batch('archive', [a.id, b.id])
    expect(exact).toEqual({ op: 'archive', succeeded: [a.id, b.id], failed: [] })
    await service.batch('unarchive', [a.id, b.id])

    const error = await captureError(service.batch('archive', [a.id, b.id, c.id]))
    expect(error.code).toBe('batch-limit-exceeded')
    expect(error.status).toBe(400)
    expect(error.details).toEqual({ limit: 2, count: 3 })
    expect([a.id, b.id, c.id].every(id => service.get(id)?.archived === false)).toBe(true)
  })

  it('archive/unarchive 幂等且不触碰磁盘，缺失 id 进入 failed 不中断', async () => {
    const { service } = makeService()
    const group = await service.create(alphaDir)
    await writeFile(path.join(alphaDir, 'f.txt'), 'data')

    const archived = await service.batch('archive', [group.id, group.id, 'missing'])
    expect(archived).toEqual({
      op: 'archive',
      succeeded: [group.id, group.id],
      failed: [{ id: 'missing', code: 'group-not-found', message: '组空间不存在: missing' }],
    })
    expect(service.get(group.id)?.archived).toBe(true)

    const archivedAgain = await service.batch('archive', [group.id])
    expect(archivedAgain).toEqual({ op: 'archive', succeeded: [group.id], failed: [] })
    expect(service.get(group.id)?.archived).toBe(true)

    const unarchived = await service.batch('unarchive', [group.id])
    expect(unarchived).toEqual({ op: 'unarchive', succeeded: [group.id], failed: [] })
    const unarchivedAgain = await service.batch('unarchive', [group.id])
    expect(unarchivedAgain).toEqual({ op: 'unarchive', succeeded: [group.id], failed: [] })
    expect(service.get(group.id)?.archived).toBe(false)
    expect(await fsp.readFile(path.join(alphaDir, 'f.txt'), 'utf8')).toBe('data')
  })

  it('remove/delete 未确认 412 零副作用；确认后部分成功部分失败（护栏项失败）', async () => {
    const { service, store, bridge } = makeService()
    const alpha = await service.create(alphaDir)
    const homeGroup = await service.create(home)
    await writeFile(path.join(alphaDir, 'w1', 'f.txt'), 'data')
    bridge.addWorkspace(path.join(alphaDir, 'w1'), 'W1', ['s1'])
    const recordsBefore = structuredClone(store.listRecords())

    const deleteError = await captureError(service.batch('delete', [alpha.id]))
    expect(deleteError.code).toBe('confirm-required')
    expect(deleteError.status).toBe(412)
    const removeError = await captureError(service.batch('remove', [alpha.id], { mode: 'keep-ungrouped' }))
    expect(removeError.code).toBe('confirm-required')
    expect(removeError.status).toBe(412)
    expect(store.listRecords()).toEqual(recordsBefore)
    expect(await exists(alphaDir)).toBe(true)
    expect(bridge.list()).toHaveLength(1)
    expect(bridge.archivedSessions).toEqual([])

    const result = await service.batch('delete', [alpha.id, homeGroup.id], { confirm: true })
    expect(result).toEqual({
      op: 'delete',
      succeeded: [alpha.id],
      failed: [{ id: homeGroup.id, code: 'invalid-request', message: '拒绝删除根目录、主目录或系统目录' }],
    })
    expect(store.getRecord(alpha.id)).toBeUndefined()
    expect(await exists(alphaDir)).toBe(false)
    expect(store.getRecord(homeGroup.id)).toBeDefined()
    expect(await exists(home)).toBe(true)
    expect(bridge.archivedSessions).toEqual(['s1'])
    expect(bridge.list()).toEqual([])
  })
})