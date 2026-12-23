import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { GroupSpaceGlobal, GroupSpaceRecord, WorkspaceSummary } from '../../src/contract.js'
import type { GroupSpaceStore } from '../../src/storage.js'
import type { WorkspaceBridge } from '../../src/workspace-bridge.js'

/** Create a temp directory whose returned path is already realpath-resolved. */
export async function makeTempDir(prefix = 'wg-test-'): Promise<string> {
  const created = await fsp.mkdtemp(path.join(os.tmpdir(), prefix))
  return await fsp.realpath(created)
}

/** In-memory GroupSpaceStore for service tests. */
export class MemoryGroupSpaceStore implements GroupSpaceStore {
  readonly records = new Map<string, GroupSpaceRecord>()
  global: GroupSpaceGlobal = {}
  private readonly listeners = new Set<() => void>()

  listRecords(): GroupSpaceRecord[] {
    return [...this.records.values()]
  }

  getRecord(id: string): GroupSpaceRecord | undefined {
    return this.records.get(id)
  }

  async putRecord(record: GroupSpaceRecord): Promise<void> {
    this.records.set(record.id, record)
    this.notify()
  }

  async deleteRecord(id: string): Promise<boolean> {
    const existed = this.records.delete(id)
    if (existed) this.notify()
    return existed
  }

  getGlobal(): GroupSpaceGlobal {
    return this.global
  }

  async setGlobal(global: GroupSpaceGlobal): Promise<void> {
    this.global = global
    this.notify()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async close(): Promise<void> {}

  notify(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

function cloneWorkspace(workspace: WorkspaceSummary): WorkspaceSummary {
  return { ...workspace, sessionIds: [...workspace.sessionIds] }
}

/** In-memory WorkspaceBridge fake with failure injection. */
export class MemoryWorkspaceBridge implements WorkspaceBridge {
  readonly workspaces = new Map<string, WorkspaceSummary>()
  readonly archivedSessions: string[] = []
  readonly archiveFailures = new Set<string>()
  readonly createFailures = new Set<string>()
  private counter = 0

  list(): WorkspaceSummary[] {
    return [...this.workspaces.values()].map(cloneWorkspace)
  }

  async createWorkspace(workspacePath: string, title?: string): Promise<WorkspaceSummary> {
    if (this.createFailures.has(workspacePath)) throw new Error('simulated create failure: ' + workspacePath)
    const existing = [...this.workspaces.values()].find(workspace => workspace.path === workspacePath)
    if (existing !== undefined) return cloneWorkspace(existing)
    this.counter += 1
    const workspace: WorkspaceSummary = {
      workspaceId: 'ws-' + String(this.counter),
      path: workspacePath,
      title: title ?? path.basename(workspacePath),
      sessionIds: [],
    }
    this.workspaces.set(workspace.workspaceId, workspace)
    return cloneWorkspace(workspace)
  }

  async setTitle(workspaceId: string, title: string): Promise<void> {
    const workspace = this.workspaces.get(workspaceId)
    if (workspace === undefined) throw new Error('unknown workspace: ' + workspaceId)
    workspace.title = title
  }

  async deleteRegistration(workspaceId: string): Promise<boolean> {
    return this.workspaces.delete(workspaceId)
  }

  async resolveByPath(workspacePath: string): Promise<WorkspaceSummary | undefined> {
    const found = [...this.workspaces.values()].find(workspace => workspace.path === workspacePath)
    return found === undefined ? undefined : cloneWorkspace(found)
  }

  async archiveSession(sessionId: string): Promise<void> {
    if (this.archiveFailures.has(sessionId)) throw new Error('simulated archive failure: ' + sessionId)
    if (!this.archivedSessions.includes(sessionId)) this.archivedSessions.push(sessionId)
  }

  /** Test helper: register a workspace with sessions directly. */
  addWorkspace(workspacePath: string, title: string, sessionIds: string[] = []): WorkspaceSummary {
    this.counter += 1
    const workspace: WorkspaceSummary = {
      workspaceId: 'ws-' + String(this.counter),
      path: workspacePath,
      title,
      sessionIds: [...sessionIds],
    }
    this.workspaces.set(workspace.workspaceId, workspace)
    return cloneWorkspace(workspace)
  }
}
