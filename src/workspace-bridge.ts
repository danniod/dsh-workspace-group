/** Adapter over ctx.workspaceRegistry (workspace list/create/delete/rename and session archive). */
import type { Workspace, WorkspaceRegistry } from '@deepseek-ai/dsh-workspace'
import { ERROR_CODES, type WorkspaceSummary } from './contract.js'
import { GroupSpaceError } from './errors.js'

type WorkspaceIdValue = Workspace['id']
type ArchiveSessionId = Parameters<WorkspaceRegistry['archiveSession']>[0]

/** Workspace operations used by GroupSpaceService. */
export interface WorkspaceBridge {
  list(): WorkspaceSummary[]
  createWorkspace(path: string, title?: string): Promise<WorkspaceSummary>
  setTitle(workspaceId: string, title: string): Promise<void>
  deleteRegistration(workspaceId: string): Promise<boolean>
  resolveByPath(path: string): Promise<WorkspaceSummary | undefined>
  archiveSession(sessionId: string): Promise<void>
}

/** WorkspaceBridge backed by the DSH workspace registry. */
export class RegistryWorkspaceBridge implements WorkspaceBridge {
  private readonly registry: WorkspaceRegistry

  constructor(registry: WorkspaceRegistry) {
    this.registry = registry
  }

  private toSummary(workspace: Workspace): WorkspaceSummary {
    return {
      workspaceId: String(workspace.id),
      path: this.registry.environments.mainDirectory(workspace.defaultEnvironmentId),
      title: workspace.title,
      sessionIds: workspace.sessionIds.map(id => String(id)),
    }
  }

  list(): WorkspaceSummary[] {
    return this.registry.list().map(workspace => this.toSummary(workspace))
  }

  async createWorkspace(path: string, title?: string): Promise<WorkspaceSummary> {
    const workspace = await this.registry.create(path, title)
    return this.toSummary(workspace)
  }

  async setTitle(workspaceId: string, title: string): Promise<void> {
    const id = workspaceId as WorkspaceIdValue
    const workspace = this.registry.get(id)
    if (workspace === undefined) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_NOT_FOUND, '工作区不存在: ' + workspaceId, { workspaceId })
    }
    await workspace.setTitle(title)
  }

  async deleteRegistration(workspaceId: string): Promise<boolean> {
    const id = workspaceId as WorkspaceIdValue
    return await this.registry.delete(id)
  }

  async resolveByPath(path: string): Promise<WorkspaceSummary | undefined> {
    const workspace = await this.registry.resolveByPath(path)
    return workspace === undefined ? undefined : this.toSummary(workspace)
  }

  async archiveSession(sessionId: string): Promise<void> {
    const id = sessionId as ArchiveSessionId
    // stopActivity: removing/deleting a group must also archive sessions that are still running.
    await this.registry.archiveSession(id, { stopActivity: true } as Parameters<WorkspaceRegistry['archiveSession']>[1])
  }
}
