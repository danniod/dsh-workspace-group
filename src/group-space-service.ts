/** Domain service for group spaces: CRUD, archive/default, move, remove, delete, batch, workspace creation. */
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  ERROR_CODES, type BatchFailure, type BatchOp, type BatchResult, type DeleteResult,
  type GroupSpaceGlobal, type GroupSpaceRecord, type GroupSpaceView, type GroupSpacesSnapshot,
  type ImportCandidate, type ImportCreatedGroup, type ImportPreview, type ImportResult,
  type MoveResult, type PickerListing, type PluginConfig, type RemoveMode, type RemoveResult,
  type WorkspaceSummary,
} from './contract.js'
import { resolveConfig } from './config.js'
import { errorMessage, GroupSpaceError } from './errors.js'
import type { FileSystem } from './file-system-ops.js'
import {
  expandHome, isFullyQualified, isProtectedDeletionPath, isSameOrDescendant,
  isStrictDescendant, relativeWithin, replacePathPrefix, validateDirectoryName,
} from './path-utils.js'
import type { GroupSpaceStore } from './storage.js'
import type { WorkspaceBridge } from './workspace-bridge.js'
import { parseWorkspaceJson, resolveImportCandidates, type WorkspaceJsonDocument } from './workspace-json-import.js'

/** Subset of the cordis logger used by the service. */
export interface ServiceLogger {
  warn(format: string, ...args: unknown[]): void
}

/** Construction dependencies (allows in-memory fake storage/bridge in tests). */
export interface GroupSpaceServiceDeps {
  store: GroupSpaceStore
  fs: FileSystem
  bridge: WorkspaceBridge
  config?: Partial<PluginConfig>
  now?: () => string
  generateId?: () => string
  logger?: ServiceLogger | undefined
}

/** Batch options accepted by batch(). */
export interface BatchOptions {
  mode?: RemoveMode | undefined
  confirm?: boolean | undefined
}

interface MoveRelocation {
  workspace: WorkspaceSummary
  relative: string
}

interface MoveRollbackContext {
  src: string
  target: string
  crossDisk: boolean
  original: GroupSpaceRecord
  originalGlobal: GroupSpaceGlobal
  relocations: MoveRelocation[]
  created: WorkspaceSummary[]
  deleted: WorkspaceSummary[]
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    groupSpaces: GroupSpaceService
  }
}

/** Authoritative host service for group spaces. All writes are serialized through an internal queue. */
export class GroupSpaceService {
  private readonly store: GroupSpaceStore
  private readonly fs: FileSystem
  private readonly bridge: WorkspaceBridge
  private readonly config: PluginConfig
  private readonly now: () => string
  private readonly generateId: () => string
  private readonly logger: ServiceLogger | undefined
  private readonly listeners = new Set<() => void>()
  private readonly unsubscribeStore: () => void
  private chain: Promise<void> = Promise.resolve()

  constructor(deps: GroupSpaceServiceDeps) {
    this.store = deps.store
    this.fs = deps.fs
    this.bridge = deps.bridge
    this.config = resolveConfig(deps.config)
    this.now = deps.now ?? (() => new Date().toISOString())
    this.generateId = deps.generateId ?? (() => randomUUID())
    this.logger = deps.logger
    this.unsubscribeStore = this.store.subscribe(() => this.notify())
  }

  /** Release subscriptions held by the service. */
  dispose(): void {
    this.unsubscribeStore()
    this.listeners.clear()
  }

  /** Subscribe to state changes. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Remove a previously registered listener. */
  unsubscribe(listener: () => void): void {
    this.listeners.delete(listener)
  }

  /** Notify listeners (also called by the plugin when the workspace registry changes). */
  notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch (error) {
        this.logger?.warn('groupSpaces listener failed: ' + errorMessage(error))
      }
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task)
    this.chain = run.then(() => undefined, () => undefined)
    return run
  }

  private logWarning(message: string): void {
    this.logger?.warn(message)
  }

  // ---------- reads ----------

  list(options: { includeArchived?: boolean } = {}): GroupSpaceRecord[] {
    const records = this.sortedRecords()
    if (options.includeArchived === false) return records.filter(record => !record.archived)
    return records
  }

  get(id: string): GroupSpaceRecord | undefined {
    return this.store.getRecord(id)
  }

  getDefault(): GroupSpaceRecord | undefined {
    const id = this.store.getGlobal().defaultGroupSpaceId
    return id === undefined ? undefined : this.store.getRecord(id)
  }

  snapshot(): GroupSpacesSnapshot {
    const global = this.store.getGlobal()
    const snapshot: GroupSpacesSnapshot = { groups: this.buildViews() }
    if (global.defaultGroupSpaceId !== undefined) snapshot.defaultGroupSpaceId = global.defaultGroupSpaceId
    if (global.lastPickerDirectory !== undefined) snapshot.lastPickerDirectory = global.lastPickerDirectory
    if (global.importInitialized !== undefined) snapshot.importInitialized = global.importInitialized
    return snapshot
  }

  /** Project one group space view, or undefined when absent. */
  viewOf(id: string): GroupSpaceView | undefined {
    return this.buildViews().find(view => view.id === id)
  }

  /** Resolve the owning group space for a workspace path using the longest ancestor prefix. */
  resolveGroupByWorkspacePath(workspacePath: string): GroupSpaceRecord | undefined {
    if (typeof workspacePath !== 'string' || workspacePath.length === 0) return undefined
    const normalized = path.resolve(expandHome(workspacePath, this.fs.home()))
    let best: GroupSpaceRecord | undefined
    for (const record of this.store.listRecords()) {
      if (!isSameOrDescendant(record.path, normalized)) continue
      if (best === undefined || record.path.length > best.path.length) best = record
    }
    return best
  }

  private sortedRecords(): GroupSpaceRecord[] {
    return this.store.listRecords().slice().sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }

  private assignedWorkspaces(records: GroupSpaceRecord[], workspaces: WorkspaceSummary[]): Map<string, WorkspaceSummary[]> {
    const map = new Map<string, WorkspaceSummary[]>()
    for (const record of records) map.set(record.id, [])
    for (const workspace of workspaces) {
      let owner: GroupSpaceRecord | undefined
      for (const record of records) {
        if (!isSameOrDescendant(record.path, workspace.path)) continue
        if (owner === undefined || record.path.length > owner.path.length) owner = record
      }
      if (owner !== undefined) map.get(owner.id)?.push(workspace)
    }
    return map
  }

  private buildViews(): GroupSpaceView[] {
    const records = this.sortedRecords()
    const workspaces = this.bridge.list()
    const assigned = this.assignedWorkspaces(records, workspaces)
    const defaultId = this.store.getGlobal().defaultGroupSpaceId
    return records.map(record => {
      const own = assigned.get(record.id) ?? []
      return {
        ...record,
        isDefault: record.id === defaultId,
        workspaces: own.map(workspace => ({ ...workspace, sessionIds: [...workspace.sessionIds] })),
        workspaceCount: own.length,
        sessionCount: own.reduce((sum, workspace) => sum + workspace.sessionIds.length, 0),
      }
    })
  }

  private requireRecord(id: string): GroupSpaceRecord {
    if (typeof id !== 'string' || id.length === 0) {
      throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '组空间 ID 无效', { id })
    }
    const record = this.store.getRecord(id)
    if (record === undefined) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_NOT_FOUND, '组空间不存在: ' + id, { id })
    }
    return record
  }

  private resolvePathInput(input: string, field: string): string {
    if (typeof input !== 'string' || input.length === 0) {
      throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, field + ' 必须为非空字符串', { field })
    }
    const expanded = expandHome(input, this.fs.home())
    if (!isFullyQualified(expanded)) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '路径必须为绝对路径', { path: input })
    }
    return expanded
  }

  private async statOrInvalid(target: string, message: string): Promise<{ isDirectory: boolean; isFile: boolean; dev: number; size: number }> {
    try {
      return await this.fs.stat(target)
    } catch (error) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, message, { path: target, cause: errorMessage(error) })
    }
  }

  // ---------- writes (public wrappers enqueue) ----------

  create(inputPath: string, name?: string): Promise<GroupSpaceRecord> {
    return this.enqueue(() => this.createInternal(inputPath, name))
  }

  rename(id: string, name: string): Promise<GroupSpaceRecord> {
    return this.enqueue(() => this.renameInternal(id, name))
  }

  setArchived(id: string, archived: boolean): Promise<GroupSpaceRecord> {
    return this.enqueue(() => this.setArchivedInternal(id, archived))
  }

  setDefault(id: string): Promise<void> {
    return this.enqueue(() => this.setDefaultInternal(id))
  }

  createWorkspace(groupId: string, dirName: string, displayName?: string): Promise<WorkspaceSummary> {
    return this.enqueue(() => this.createWorkspaceInternal(groupId, dirName, displayName))
  }

  move(id: string, targetPath: string, confirmCrossDisk?: boolean): Promise<MoveResult> {
    return this.enqueue(() => this.moveInternal(id, targetPath, confirmCrossDisk))
  }

  remove(id: string, mode: RemoveMode): Promise<RemoveResult> {
    return this.enqueue(() => this.removeInternal(id, mode))
  }

  delete(id: string, confirm?: boolean): Promise<DeleteResult> {
    return this.enqueue(() => this.deleteInternal(id, confirm))
  }

  batch(op: BatchOp, ids: readonly string[], opts: BatchOptions = {}): Promise<BatchResult> {
    return this.enqueue(() => this.batchInternal(op, ids, opts))
  }

  /** Preview candidate group spaces derived from a DSH workspace.json. */
  importPreview(inputPath?: string): Promise<ImportPreview> {
    return this.loadImportData(inputPath).then(async (data) => {
      if (!data.exists) {
        return { sourcePath: data.sourcePath, exists: false, totalWorkspaces: 0, candidates: [], skipped: [] }
      }
      const derived = await this.deriveImportCandidates(data)
      return {
        sourcePath: data.sourcePath,
        exists: true,
        totalWorkspaces: data.document.workspaces.length,
        ...derived,
      }
    })
  }

  /** Import candidate group spaces (read-only on workspace.json; never modifies registrations). */
  importFromWorkspaceJson(inputPath?: string): Promise<ImportResult> {
    return this.enqueue(() => this.importInternal(inputPath))
  }

  /** Mark the first-run import prompt as resolved (confirmed or skipped). */
  dismissImport(): Promise<void> {
    return this.enqueue(async () => {
      const global = this.store.getGlobal()
      if (global.importInitialized === true) return
      await this.store.setGlobal({ ...global, importInitialized: true })
    })
  }

  // ---------- import ----------

  private resolveImportSourcePath(inputPath?: string): string {
    const explicit = typeof inputPath === 'string' ? inputPath.trim() : ''
    if (explicit !== '') {
      const expanded = expandHome(explicit, this.fs.home())
      if (!isFullyQualified(expanded)) {
        throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '导入文件路径必须为绝对路径', { path: inputPath })
      }
      return path.resolve(expanded)
    }
    const dshHome = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME !== ''
      ? expandHome(process.env.DSH_HOME, this.fs.home())
      : path.join(this.fs.home(), '.dsh')
    return path.join(dshHome, 'storages', 'workspace.json')
  }

  private async loadImportData(inputPath?: string): Promise<{
    sourcePath: string
    exists: boolean
    document: WorkspaceJsonDocument
  }> {
    const sourcePath = this.resolveImportSourcePath(inputPath)
    let text: string
    try {
      text = await this.fs.readTextFile(sourcePath)
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error
        ? (error as { code?: unknown }).code
        : undefined
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return { sourcePath, exists: false, document: { workspaces: [] } }
      }
      throw new GroupSpaceError(ERROR_CODES.IMPORT_SOURCE_INVALID, '无法读取 workspace.json: ' + sourcePath, {
        path: sourcePath,
        cause: errorMessage(error),
      })
    }
    return { sourcePath, exists: true, document: parseWorkspaceJson(text) }
  }

  private async deriveImportCandidates(data: {
    sourcePath: string
    exists: boolean
    document: WorkspaceJsonDocument
  }): Promise<{ candidates: ImportCandidate[]; skipped: ImportResult['skipped'] }> {
    return await resolveImportCandidates({
      workspaces: data.document.workspaces,
      defaultWorkspaceId: data.document.defaultWorkspaceId,
      existingGroups: this.store.listRecords(),
      resolveDirectory: (parent) => this.fs.realpath(parent),
    })
  }

  private async importInternal(inputPath?: string): Promise<ImportResult> {
    const data = await this.loadImportData(inputPath)
    if (!data.exists) {
      return {
        sourcePath: data.sourcePath,
        exists: false,
        totalWorkspaces: 0,
        importedWorkspaces: 0,
        created: [],
        skipped: [],
      }
    }
    const { candidates, skipped } = await this.deriveImportCandidates(data)
    const timestamp = this.now()
    const created: ImportCreatedGroup[] = []
    for (const candidate of candidates) {
      const record: GroupSpaceRecord = {
        id: this.generateId(),
        name: candidate.name,
        path: candidate.path,
        archived: false,
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      await this.store.putRecord(record)
      created.push({
        id: record.id,
        name: record.name,
        path: record.path,
        workspaceCount: candidate.workspaceCount,
        sessionCount: candidate.sessionCount,
      })
    }
    const global = this.store.getGlobal()
    const currentDefault = global.defaultGroupSpaceId
    const validDefault = currentDefault !== undefined && this.store.getRecord(currentDefault) !== undefined
    const defaultCandidate = candidates.find(candidate => candidate.isDefaultCandidate)
    const defaultId = validDefault
      ? currentDefault
      : (created.find(group => defaultCandidate !== undefined && group.path === defaultCandidate.path)?.id ?? created[0]?.id)
    await this.store.setGlobal({
      ...global,
      ...(defaultId !== undefined ? { defaultGroupSpaceId: defaultId } : {}),
      importInitialized: true,
    })
    return {
      sourcePath: data.sourcePath,
      exists: true,
      totalWorkspaces: data.document.workspaces.length,
      importedWorkspaces: created.reduce((sum, group) => sum + group.workspaceCount, 0),
      created,
      skipped,
      ...(defaultId !== undefined ? { defaultGroupSpaceId: defaultId } : {}),
    }
  }

  // ---------- create ----------

  private async createInternal(inputPath: string, name?: string): Promise<GroupSpaceRecord> {
    const expanded = this.resolvePathInput(inputPath, 'path')
    const stats = await this.statOrInvalid(expanded, '目录不存在: ' + inputPath)
    if (!stats.isDirectory) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '路径不是目录: ' + inputPath, { path: inputPath })
    }
    let canonical: string
    try {
      canonical = await this.fs.realpath(expanded)
    } catch (error) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '无法解析目录路径: ' + inputPath, { path: inputPath, cause: errorMessage(error) })
    }
    for (const record of this.store.listRecords()) {
      if (record.path === canonical || isSameOrDescendant(record.path, canonical) || isSameOrDescendant(canonical, record.path)) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_CONFLICT, '目录与已有组空间冲突: ' + record.name, {
          path: canonical,
          conflictWith: record.id,
          conflictPath: record.path,
        })
      }
    }
    let displayName: string
    if (name === undefined) {
      displayName = path.basename(canonical) || canonical
    } else {
      if (typeof name !== 'string' || name.trim().length === 0) {
        throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '组空间名称不能为空', { field: 'name' })
      }
      displayName = name.trim()
    }
    const timestamp = this.now()
    const record: GroupSpaceRecord = {
      id: this.generateId(),
      name: displayName,
      path: canonical,
      archived: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    await this.store.putRecord(record)
    const global = this.store.getGlobal()
    const currentDefault = global.defaultGroupSpaceId
    if (currentDefault === undefined || this.store.getRecord(currentDefault) === undefined) {
      try {
        await this.store.setGlobal({ ...global, defaultGroupSpaceId: record.id })
      } catch (error) {
        try {
          await this.store.deleteRecord(record.id)
        } catch {
          // rollback is best-effort
        }
        throw error
      }
    }
    return record
  }

  // ---------- rename / archive / default ----------

  private async renameInternal(id: string, name: string): Promise<GroupSpaceRecord> {
    const record = this.requireRecord(id)
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '组空间名称不能为空', { field: 'name' })
    }
    const trimmed = name.trim()
    if (trimmed === record.name) return record
    const next: GroupSpaceRecord = { ...record, name: trimmed, updatedAt: this.now() }
    await this.store.putRecord(next)
    return next
  }

  private async setArchivedInternal(id: string, archived: boolean): Promise<GroupSpaceRecord> {
    const record = this.requireRecord(id)
    if (typeof archived !== 'boolean') {
      throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, 'archived 必须为布尔值', { field: 'archived' })
    }
    if (record.archived === archived) return record
    const next: GroupSpaceRecord = { ...record, archived, updatedAt: this.now() }
    await this.store.putRecord(next)
    return next
  }

  private async setDefaultInternal(id: string): Promise<void> {
    this.requireRecord(id)
    const global = this.store.getGlobal()
    if (global.defaultGroupSpaceId === id) return
    await this.store.setGlobal({ ...global, defaultGroupSpaceId: id })
  }

  // ---------- create workspace ----------

  private async createWorkspaceInternal(groupId: string, dirName: string, displayName?: string): Promise<WorkspaceSummary> {
    const group = this.requireRecord(groupId)
    const nameError = validateDirectoryName(dirName)
    if (nameError !== null) {
      throw new GroupSpaceError(ERROR_CODES.WORKSPACE_NAME_INVALID, nameError, { dirName })
    }
    if (!(await this.fs.isDirectory(group.path))) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '组空间目录不存在: ' + group.path, { groupId, path: group.path })
    }
    let groupReal: string
    try {
      groupReal = await this.fs.realpath(group.path)
    } catch (error) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '无法解析组空间目录: ' + group.path, { groupId, path: group.path, cause: errorMessage(error) })
    }
    const expected = path.join(group.path, dirName)
    if (!isStrictDescendant(group.path, expected)) {
      throw new GroupSpaceError(ERROR_CODES.WORKSPACE_PATH_INVALID, '工作区路径不在组空间目录内', { path: expected, groupPath: group.path })
    }
    // The parent must resolve inside the group before anything is created on disk.
    let parentReal: string
    try {
      parentReal = await this.fs.realpath(path.dirname(expected))
    } catch (error) {
      throw new GroupSpaceError(ERROR_CODES.WORKSPACE_PATH_INVALID, '无法解析工作区父目录: ' + path.dirname(expected), { path: expected, cause: errorMessage(error) })
    }
    if (parentReal !== groupReal) {
      throw new GroupSpaceError(ERROR_CODES.WORKSPACE_PATH_INVALID, '工作区父目录解析后不在组空间内', { path: parentReal, groupPath: groupReal })
    }
    let createdDir = false
    if (await this.fs.exists(expected)) {
      if (!(await this.fs.isDirectory(expected))) {
        throw new GroupSpaceError(ERROR_CODES.WORKSPACE_PATH_INVALID, '目标路径已存在且不是目录: ' + expected, { path: expected })
      }
    } else {
      try {
        await this.fs.mkdir(expected)
        createdDir = true
      } catch (error) {
        if (!(await this.fs.isDirectory(expected))) {
          throw new GroupSpaceError(ERROR_CODES.WORKSPACE_PATH_INVALID, '无法创建工作区目录: ' + expected, { path: expected, cause: errorMessage(error) })
        }
      }
    }
    let canonical: string
    try {
      canonical = await this.fs.realpath(expected)
    } catch (error) {
      if (createdDir) await this.fs.removeDirectory(expected).catch(() => undefined)
      throw new GroupSpaceError(ERROR_CODES.WORKSPACE_PATH_INVALID, '无法解析工作区路径: ' + expected, { path: expected, cause: errorMessage(error) })
    }
    if (!isStrictDescendant(groupReal, canonical) || !isStrictDescendant(group.path, canonical)) {
      if (createdDir) await this.fs.removeDirectory(canonical).catch(() => undefined)
      throw new GroupSpaceError(ERROR_CODES.WORKSPACE_PATH_INVALID, '工作区目录解析后不在组空间内', { path: canonical, groupPath: group.path })
    }
    const title = typeof displayName === 'string' && displayName.trim().length > 0 ? displayName.trim() : dirName
    try {
      const existing = await this.bridge.resolveByPath(canonical)
      let summary: WorkspaceSummary
      if (existing !== undefined) {
        if (existing.title !== title) {
          await this.bridge.setTitle(existing.workspaceId, title)
          summary = { ...existing, title }
        } else {
          summary = existing
        }
      } else {
        summary = await this.bridge.createWorkspace(canonical, title)
      }
      this.notify()
      return summary
    } catch (error) {
      if (createdDir) await this.fs.removeDirectory(canonical).catch(() => undefined)
      throw error
    }
  }

  // ---------- move ----------

  private async moveInternal(id: string, targetPathInput: string, confirmCrossDisk?: boolean): Promise<MoveResult> {
    const record = this.requireRecord(id)
    const src = record.path
    const srcStats = await this.statOrInvalid(src, '组空间目录不存在或不可访问: ' + src)
    if (!srcStats.isDirectory) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '组空间路径不是目录: ' + src, { path: src })
    }
    const expandedTarget = this.resolvePathInput(targetPathInput, 'targetPath')
    const lexicalTarget = path.resolve(expandedTarget)

    const ancestor = await this.fs.nearestExistingAncestor(lexicalTarget)
    const ancestorStats = await this.statOrInvalid(ancestor, '无法访问目标路径的父级目录: ' + ancestor)
    if (!ancestorStats.isDirectory && ancestor !== lexicalTarget) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '目标路径的父级不是目录: ' + ancestor, { path: targetPathInput })
    }
    let ancestorReal: string
    try {
      ancestorReal = await this.fs.realpath(ancestor)
    } catch (error) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '无法解析目标路径', { path: targetPathInput, cause: errorMessage(error) })
    }
    const ancestorRel = relativeWithin(ancestor, lexicalTarget) ?? ''
    const target = ancestorRel === '' ? ancestorReal : path.join(ancestorReal, ancestorRel)

    if (isSameOrDescendant(src, lexicalTarget) || isSameOrDescendant(src, target)) {
      throw new GroupSpaceError(ERROR_CODES.MOVE_TARGET_IN_SOURCE, '不能将组空间移动到自身或其子目录', { from: src, to: target })
    }
    const targetParent = path.dirname(target)
    if (!(await this.fs.isDirectory(targetParent))) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '目标路径的父目录不存在: ' + targetParent, { path: target, parent: targetParent })
    }
    for (const other of this.store.listRecords()) {
      if (other.id === id) continue
      if (other.path === target || isSameOrDescendant(other.path, target) || isSameOrDescendant(target, other.path)) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_CONFLICT, '目标路径与组空间冲突: ' + other.name, {
          path: target,
          conflictWith: other.id,
          conflictPath: other.path,
        })
      }
    }
    if (await this.fs.exists(target)) {
      const targetStats = await this.fs.stat(target)
      if (!targetStats.isDirectory) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_CONFLICT, '目标路径已存在且不是目录: ' + target, { path: target })
      }
      const entries = await this.fs.readdir(target)
      if (entries.length > 0) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_CONFLICT, '目标目录已存在且非空: ' + target, { path: target })
      }
    }

    const workspaces = this.bridge.list()
    const affected = workspaces.filter(workspace => isSameOrDescendant(src, workspace.path))
    const affectedWorkspaces = affected.length
    const ungroupedSessions = affected.reduce((sum, workspace) => sum + workspace.sessionIds.length, 0)
    const crossDisk = await this.fs.isCrossDisk(src, target)
    if (crossDisk && confirmCrossDisk !== true) {
      throw new GroupSpaceError(ERROR_CODES.CROSS_DISK_CONFIRM_REQUIRED, '跨磁盘移动需要二次确认', {
        from: src,
        to: target,
        crossDisk: true,
        affectedWorkspaces,
        ungroupedSessions,
      })
    }

    const relocations: MoveRelocation[] = affected.map(workspace => ({
      workspace,
      relative: relativeWithin(src, workspace.path) ?? '',
    }))
    const originalGlobal = this.store.getGlobal()

    try {
      await this.fs.moveDirectory(src, target, crossDisk)
    } catch (error) {
      if (error instanceof GroupSpaceError) throw error
      throw new GroupSpaceError(ERROR_CODES.INTERNAL_ERROR, '移动目录失败: ' + errorMessage(error), { from: src, to: target, crossDisk })
    }

    const created: WorkspaceSummary[] = []
    const deleted: WorkspaceSummary[] = []
    const rollbackContext: MoveRollbackContext = {
      src,
      target,
      crossDisk,
      original: record,
      originalGlobal,
      relocations,
      created,
      deleted,
    }
    try {
      for (const item of relocations) {
        const newPath = item.relative === '' ? target : path.join(target, item.relative)
        await this.bridge.deleteRegistration(item.workspace.workspaceId)
        deleted.push(item.workspace)
        const createdWorkspace = await this.bridge.createWorkspace(newPath, item.workspace.title)
        created.push(createdWorkspace)
      }
      const nextRecord: GroupSpaceRecord = { ...record, path: target, updatedAt: this.now() }
      await this.store.putRecord(nextRecord)
      const global = this.store.getGlobal()
      let nextGlobal: GroupSpaceGlobal = global
      if (global.lastPickerDirectory !== undefined) {
        const expandedPicker = path.resolve(expandHome(global.lastPickerDirectory, this.fs.home()))
        const replaced = replacePathPrefix(src, target, expandedPicker)
        if (replaced !== null) nextGlobal = { ...global, lastPickerDirectory: replaced }
      }
      if (nextGlobal !== global) await this.store.setGlobal(nextGlobal)
      return {
        from: src,
        to: target,
        crossDisk,
        affectedWorkspaces,
        ungroupedSessions,
      }
    } catch (error) {
      await this.rollbackMove(rollbackContext)
      if (error instanceof GroupSpaceError) throw error
      throw new GroupSpaceError(ERROR_CODES.INTERNAL_ERROR, '移动组空间失败: ' + errorMessage(error), { from: src, to: target, crossDisk })
    }
  }

  private async rollbackMove(context: MoveRollbackContext): Promise<void> {
    const { src, target, crossDisk, original, originalGlobal, relocations, created, deleted } = context
    let restoredDir = false
    try {
      if (await this.fs.exists(target)) {
        await this.fs.moveDirectory(target, src, crossDisk)
        restoredDir = true
      }
    } catch (error) {
      this.logWarning('groupSpaces: 回滚目录移动失败: ' + errorMessage(error))
    }
    if (restoredDir) {
      for (const workspace of created) {
        try {
          await this.bridge.deleteRegistration(workspace.workspaceId)
        } catch (error) {
          this.logWarning('groupSpaces: 回滚新工作区登记失败: ' + errorMessage(error))
        }
      }
      const deletedIds = new Set(deleted.map(workspace => workspace.workspaceId))
      for (const item of relocations) {
        if (!deletedIds.has(item.workspace.workspaceId)) continue
        try {
          await this.bridge.createWorkspace(item.workspace.path, item.workspace.title)
        } catch (error) {
          this.logWarning('groupSpaces: 回滚旧工作区登记失败: ' + errorMessage(error))
        }
      }
      const current = this.store.getRecord(original.id)
      if (current !== undefined && (current.path !== original.path || current.name !== original.name || current.archived !== original.archived)) {
        try {
          await this.store.putRecord(original)
        } catch (error) {
          this.logWarning('groupSpaces: 回滚组空间记录失败: ' + errorMessage(error))
        }
      }
    }
    const currentGlobal = this.store.getGlobal()
    if (currentGlobal.defaultGroupSpaceId !== originalGlobal.defaultGroupSpaceId || currentGlobal.lastPickerDirectory !== originalGlobal.lastPickerDirectory) {
      try {
        await this.store.setGlobal(originalGlobal)
      } catch (error) {
        this.logWarning('groupSpaces: 回滚全局状态失败: ' + errorMessage(error))
      }
    }
  }

  // ---------- remove / delete ----------

  private async removeInternal(id: string, mode: RemoveMode): Promise<RemoveResult> {
    const record = this.requireRecord(id)
    if (mode !== 'delete-sessions' && mode !== 'keep-ungrouped') {
      throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, 'mode 必须为 delete-sessions 或 keep-ungrouped', { mode })
    }
    const affected = this.bridge.list().filter(workspace => isSameOrDescendant(record.path, workspace.path))
    let deletedSessions = 0
    let keptUngroupedSessions = 0
    for (const workspace of affected) {
      if (mode === 'delete-sessions') {
        for (const sessionId of workspace.sessionIds) {
          try {
            await this.bridge.archiveSession(sessionId)
            deletedSessions += 1
          } catch (error) {
            this.logWarning('groupSpaces: 归档会话失败 ' + sessionId + ': ' + errorMessage(error))
          }
        }
      }
      try {
        await this.bridge.deleteRegistration(workspace.workspaceId)
        if (mode === 'keep-ungrouped') keptUngroupedSessions += workspace.sessionIds.length
      } catch (error) {
        this.logWarning('groupSpaces: 删除工作区登记失败 ' + workspace.workspaceId + ': ' + errorMessage(error))
      }
    }
    await this.store.deleteRecord(id)
    const global = this.store.getGlobal()
    if (global.defaultGroupSpaceId === id) {
      await this.store.setGlobal({ ...global, defaultGroupSpaceId: undefined })
    }
    return { id, deletedSessions, keptUngroupedSessions }
  }

  private async deleteInternal(id: string, confirm?: boolean): Promise<DeleteResult> {
    if (confirm !== true) {
      throw new GroupSpaceError(ERROR_CODES.CONFIRM_REQUIRED, '删除操作需要二次确认', { id })
    }
    const record = this.requireRecord(id)
    let home = this.fs.home()
    try {
      home = await this.fs.realpath(home)
    } catch {
      // keep the unresolved home path; the guard still compares it
    }
    // Re-resolve right before deletion so a later symlink swap cannot bypass the guard.
    let resolved = record.path
    try {
      resolved = await this.fs.realpath(record.path)
    } catch {
      // missing directory: metadata cleanup still proceeds below
    }
    if (isProtectedDeletionPath(record.path, home) || isProtectedDeletionPath(record.path, this.fs.home())
      || isProtectedDeletionPath(resolved, home) || isProtectedDeletionPath(resolved, this.fs.home())) {
      throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '拒绝删除根目录、主目录或系统目录', { id, path: record.path, resolved })
    }
    const affected = this.bridge.list().filter(workspace =>
      isSameOrDescendant(record.path, workspace.path) || isSameOrDescendant(resolved, workspace.path))
    // Disk first: if removing the directory fails, no metadata has been touched yet.
    if (await this.fs.exists(resolved)) {
      try {
        await this.fs.removeDirectory(resolved)
      } catch (error) {
        throw new GroupSpaceError(ERROR_CODES.INTERNAL_ERROR, '删除目录失败: ' + errorMessage(error), { id, path: resolved })
      }
    }
    let deletedSessions = 0
    for (const workspace of affected) {
      for (const sessionId of workspace.sessionIds) {
        try {
          await this.bridge.archiveSession(sessionId)
          deletedSessions += 1
        } catch (error) {
          this.logWarning('groupSpaces: 归档会话失败 ' + sessionId + ': ' + errorMessage(error))
        }
      }
    }
    for (const workspace of affected) {
      try {
        await this.bridge.deleteRegistration(workspace.workspaceId)
      } catch (error) {
        this.logWarning('groupSpaces: 删除工作区登记失败 ' + workspace.workspaceId + ': ' + errorMessage(error))
      }
    }
    await this.store.deleteRecord(id)
    const global = this.store.getGlobal()
    const nextGlobal: GroupSpaceGlobal = { ...global }
    let changed = false
    if (global.defaultGroupSpaceId === id) {
      nextGlobal.defaultGroupSpaceId = undefined
      changed = true
    }
    if (global.lastPickerDirectory !== undefined) {
      const expandedPicker = path.resolve(expandHome(global.lastPickerDirectory, this.fs.home()))
      if (isSameOrDescendant(record.path, expandedPicker)) {
        nextGlobal.lastPickerDirectory = undefined
        changed = true
      }
    }
    if (changed) await this.store.setGlobal(nextGlobal)
    return { id, deletedSessions, deletedPath: record.path }
  }

  // ---------- batch ----------

  private async batchInternal(op: BatchOp, ids: readonly string[], opts: BatchOptions): Promise<BatchResult> {
    if (op !== 'archive' && op !== 'unarchive' && op !== 'remove' && op !== 'delete') {
      throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '不支持的批处理操作', { op })
    }
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) {
      throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, 'ids 必须为字符串数组', { field: 'ids' })
    }
    if (ids.length > this.config.batchOperationLimit) {
      throw new GroupSpaceError(ERROR_CODES.BATCH_LIMIT_EXCEEDED, '单次最多处理 ' + this.config.batchOperationLimit + ' 项', {
        limit: this.config.batchOperationLimit,
        count: ids.length,
      })
    }
    if ((op === 'remove' || op === 'delete') && opts.confirm !== true) {
      throw new GroupSpaceError(ERROR_CODES.CONFIRM_REQUIRED, '批量高危操作需要二次确认', { op })
    }
    const mode = opts.mode
    let removeMode: RemoveMode | undefined
    if (mode === 'delete-sessions' || mode === 'keep-ungrouped') removeMode = mode
    if (op === 'remove' && removeMode === undefined) {
      throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '批量移除需要指定 mode', { field: 'mode' })
    }
    const succeeded: string[] = []
    const failed: BatchFailure[] = []
    for (const id of ids) {
      try {
        if (op === 'archive') {
          await this.setArchivedInternal(id, true)
        } else if (op === 'unarchive') {
          await this.setArchivedInternal(id, false)
        } else if (op === 'remove') {
          if (removeMode === undefined) throw new GroupSpaceError(ERROR_CODES.INVALID_REQUEST, '批量移除需要指定 mode', { field: 'mode' })
          await this.removeInternal(id, removeMode)
        } else {
          await this.deleteInternal(id, true)
        }
        succeeded.push(id)
      } catch (error) {
        const failure = error instanceof GroupSpaceError ? error : GroupSpaceError.from(error)
        failed.push({ id, code: failure.code, message: failure.message })
      }
    }
    return { op, succeeded, failed }
  }

  // ---------- picker ----------

  /** List child directories starting from path, last picker directory, config default, or home. */
  async pickerList(inputPath?: string): Promise<PickerListing> {
    const explicit = typeof inputPath === 'string' && inputPath.length > 0
    const candidates: string[] = []
    if (explicit) {
      candidates.push(inputPath)
    } else {
      const global = this.store.getGlobal()
      if (this.config.rememberLastPickerDirectory && global.lastPickerDirectory !== undefined && global.lastPickerDirectory.length > 0) {
        candidates.push(global.lastPickerDirectory)
      }
      if (this.config.defaultPickerDirectory.length > 0) candidates.push(this.config.defaultPickerDirectory)
      candidates.push(this.fs.home())
    }
    let lastError: unknown
    for (const candidate of candidates) {
      try {
        const listing = await this.fs.listDirectory(candidate)
        try {
          await this.rememberPickerDirectory(listing.path)
        } catch (error) {
          this.logWarning('groupSpaces: 记录最近浏览目录失败: ' + errorMessage(error))
        }
        return listing
      } catch (error) {
        lastError = error
        if (explicit) break
        if (!(error instanceof GroupSpaceError) || error.code !== ERROR_CODES.GROUP_PATH_INVALID) break
      }
    }
    if (lastError instanceof GroupSpaceError) throw lastError
    throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '无法读取目录', { path: inputPath, cause: errorMessage(lastError) })
  }

  /** Remember the last successfully browsed directory (no-op when config disables it). */
  rememberPickerDirectory(directory: string): Promise<void> {
    if (!this.config.rememberLastPickerDirectory) return Promise.resolve()
    return this.enqueue(async () => {
      const global = this.store.getGlobal()
      if (global.lastPickerDirectory === directory) return
      await this.store.setGlobal({ ...global, lastPickerDirectory: directory })
    })
  }

  /** Create one subdirectory inside an existing parent directory. */
  pickerMkdir(parentInput: string, name: string): Promise<{ path: string }> {
    return this.enqueue(async () => {
      const nameError = validateDirectoryName(name)
      if (nameError !== null) {
        throw new GroupSpaceError(ERROR_CODES.WORKSPACE_NAME_INVALID, nameError, { name })
      }
      const expanded = expandHome(parentInput, this.fs.home())
      if (!isFullyQualified(expanded)) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '父目录必须为绝对路径', { parent: parentInput })
      }
      let parentReal: string
      try {
        parentReal = await this.fs.realpath(expanded)
      } catch (error) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '父目录不存在: ' + parentInput, { parent: parentInput, cause: errorMessage(error) })
      }
      if (!(await this.fs.isDirectory(parentReal))) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '父路径不是目录: ' + parentInput, { parent: parentInput })
      }
      const target = path.join(parentReal, name)
      if (!isStrictDescendant(parentReal, target)) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '目录路径不合法', { parent: parentInput, name })
      }
      if (await this.fs.exists(target)) {
        throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_CONFLICT, '目录已存在: ' + name, { path: target })
      }
      try {
        await this.fs.mkdir(target)
      } catch (error) {
        if (await this.fs.exists(target)) {
          throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_CONFLICT, '目录已存在: ' + name, { path: target })
        }
        throw new GroupSpaceError(ERROR_CODES.INTERNAL_ERROR, '创建目录失败: ' + errorMessage(error), { path: target })
      }
      const canonical = await this.fs.realpath(target)
      this.notify()
      return { path: canonical }
    })
  }
}
