import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FileSystemOps } from '../../src/file-system-ops.js'
import { GroupSpaceService } from '../../src/group-space-service.js'
import { MemoryGroupSpaceStore, MemoryWorkspaceBridge, makeTempDir } from './helpers.js'

let root: string
let home: string
let alphaDir: string
let betaDir: string
let sourceFile: string
let originalDshHome: string | undefined

beforeEach(async () => {
  root = await makeTempDir('wg-import-')
  home = path.join(root, 'home')
  alphaDir = path.join(root, 'alpha')
  betaDir = path.join(root, 'beta')
  await fsp.mkdir(home)
  await fsp.mkdir(alphaDir)
  await fsp.mkdir(betaDir)
  sourceFile = path.join(root, 'workspace.json')
  originalDshHome = process.env.DSH_HOME
  delete process.env.DSH_HOME
})

afterEach(async () => {
  if (originalDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = originalDshHome
  await fsp.rm(root, { recursive: true, force: true })
})

function makeService() {
  const fs = new FileSystemOps({ home: () => home })
  const store = new MemoryGroupSpaceStore()
  const bridge = new MemoryWorkspaceBridge()
  const service = new GroupSpaceService({ store, fs, bridge })
  return { service, store, bridge }
}

async function writeSource(value: unknown): Promise<string> {
  const text = JSON.stringify(value)
  await fsp.writeFile(sourceFile, text)
  return text
}

function doc(workspaces: Record<string, unknown>, defaultWorkspaceId?: string) {
  return {
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, defaultWorkspaceId, workspaceIds: Object.keys(workspaces) },
    tables: { workspaces },
  }
}

describe('GroupSpaceService workspace.json import', () => {
  it('previews and imports parent directories, assigning existing workspaces by prefix', async () => {
    const original = await writeSource(doc({
      'ws-1': { path: path.join(alphaDir, 'one'), title: 'One', sessionIds: ['s-1'] },
      'ws-2': { path: path.join(alphaDir, 'two'), title: 'Two', sessionIds: ['s-2', 's-3'] },
      'ws-3': { path: path.join(betaDir, 'three'), title: 'Three', sessionIds: [] },
    }, 'ws-3'))
    const { service, bridge } = makeService()
    bridge.addWorkspace(path.join(alphaDir, 'one'), 'One', ['s-1'])
    bridge.addWorkspace(path.join(betaDir, 'three'), 'Three', [])

    const preview = await service.importPreview(sourceFile)
    expect(preview.exists).toBe(true)
    expect(preview.totalWorkspaces).toBe(3)
    expect(preview.candidates.map(c => ({ path: c.path, count: c.workspaceCount, def: c.isDefaultCandidate }))).toEqual([
      { path: alphaDir, count: 2, def: false },
      { path: betaDir, count: 1, def: true },
    ])

    const result = await service.importFromWorkspaceJson(sourceFile)
    expect(result.created).toHaveLength(2)
    expect(result.importedWorkspaces).toBe(3)
    expect(result.skipped).toEqual([])
    const snapshot = service.snapshot()
    expect(snapshot.importInitialized).toBe(true)
    expect(snapshot.groups.map(g => g.name).sort()).toEqual(['alpha', 'beta'])
    expect(snapshot.groups.find(g => g.path === betaDir)?.isDefault).toBe(true)
    expect(snapshot.groups.find(g => g.path === alphaDir)?.workspaceCount).toBe(1)
    expect(snapshot.groups.find(g => g.path === betaDir)?.workspaceCount).toBe(1)
    expect(await fsp.readFile(sourceFile, 'utf8')).toBe(original)

    // Re-import is idempotent: all candidates now conflict with existing groups.
    const again = await service.importFromWorkspaceJson(sourceFile)
    expect(again.created).toEqual([])
    expect(again.skipped).toHaveLength(2)
    expect(service.snapshot().groups).toHaveLength(2)
  })

  it('defaults to $DSH_HOME/storages/workspace.json and reports missing source', async () => {
    const dshHome = path.join(root, 'custom-home')
    process.env.DSH_HOME = dshHome
    const { service } = makeService()

    const missing = await service.importPreview()
    expect(missing.exists).toBe(false)
    expect(missing.sourcePath).toBe(path.join(dshHome, 'storages', 'workspace.json'))

    const defaultFile = missing.sourcePath
    await fsp.mkdir(path.dirname(defaultFile), { recursive: true })
    await fsp.writeFile(defaultFile, JSON.stringify(doc({
      'ws-1': { path: path.join(alphaDir, 'one'), title: 'One', sessionIds: [] },
    }, 'ws-1')))
    const imported = await service.importFromWorkspaceJson()
    expect(imported.created).toHaveLength(1)
    expect(imported.created[0]?.path).toBe(alphaDir)
  })

  it('rejects malformed source JSON with import-source-invalid', async () => {
    await fsp.writeFile(sourceFile, '{not-json')
    const { service } = makeService()
    await expect(service.importPreview(sourceFile)).rejects.toMatchObject({ code: 'import-source-invalid', status: 400 })
    await expect(service.importFromWorkspaceJson(sourceFile)).rejects.toMatchObject({ code: 'import-source-invalid' })
  })

  it('persists importInitialized via dismissImport', async () => {
    const { service, store } = makeService()
    expect(service.snapshot().importInitialized).toBeUndefined()
    await service.dismissImport()
    expect(store.getGlobal().importInitialized).toBe(true)
    expect(service.snapshot().importInitialized).toBe(true)
    await service.dismissImport()
    expect(store.getGlobal().importInitialized).toBe(true)
  })
})
