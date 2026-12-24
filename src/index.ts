/** Host entry for dsh-workspace-group (cordis plugin). */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { STORAGE_DOMAIN } from './contract.js'
import { Config, resolveConfig } from './config.js'
import type { Config as PluginConfigType } from './config.js'
import { FileSystemOps } from './file-system-ops.js'
import { GroupSpaceService } from './group-space-service.js'
import { registerGroupSpaceRoutes } from './http-routes.js'
import { DomainGroupSpaceStore, groupSpaceDomainSpec } from './storage.js'
import { RegistryWorkspaceBridge } from './workspace-bridge.js'

export { Config } from './config.js'
export { GroupSpaceError } from './errors.js'
export { FileSystemOps } from './file-system-ops.js'
export { GroupSpaceService } from './group-space-service.js'
export { createGroupSpaceHandler, registerGroupSpaceRoutes } from './http-routes.js'
export { DomainGroupSpaceStore, groupSpaceDomainSpec } from './storage.js'
export { RegistryWorkspaceBridge } from './workspace-bridge.js'
export { parseWorkspaceJson, resolveImportCandidates } from './workspace-json-import.js'
export { API_PREFIX, ERROR_CODES, PLUGIN_ID, PLUGIN_NAME, STORAGE_DOMAIN } from './contract.js'
export type {
  BatchFailure, BatchRequest, BatchResult, CreateGroupRequest, CreateWorkspaceRequest,
  DeleteGroupRequest, DeleteResult, GroupSpaceGlobal, GroupSpaceRecord, GroupSpaceView,
  GroupSpacesSnapshot, ImportCandidate, ImportCreatedGroup, ImportPreview, ImportRequest,
  ImportResult, ImportSkippedEntry, MoveGroupRequest, MoveResult, PickerEntry, PickerListing,
  PluginConfig, RemoveGroupRequest, RemoveMode, RemoveResult, UpdateGroupRequest,
  WorkspaceSummary,
} from './contract.js'

export const name = 'dsh-workspace-group'

/** Required host services; webServer is attached optionally below. */
export const inject = ['storageDomain', 'workspaceRegistry']

export async function apply(ctx: Context, config?: PluginConfigType): Promise<void> {
  const resolved = resolveConfig(config)
  const domain = await ctx.storageDomain.open(groupSpaceDomainSpec)
  ctx.effect(() => () => domain.close(), 'dsh-workspace-group.domainClose')

  const store = new DomainGroupSpaceStore(domain)
  const fs = new FileSystemOps()
  const bridge = new RegistryWorkspaceBridge(ctx.workspaceRegistry)
  const logger = ctx.logger('dsh-workspace-group')
  const service = new GroupSpaceService({ store, fs, bridge, config: resolved, logger })
  ctx.effect(() => () => { service.dispose() }, 'dsh-workspace-group.service')
  ctx.provide('groupSpaces', service)

  ctx.on('domain/changed', (change) => {
    if (change.domain === 'workspace' || change.domain === STORAGE_DOMAIN) service.notify()
  })

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => registerGroupSpaceRoutes(webCtx.webServer, service, { logger }), 'dsh-workspace-group.routes')
  })
}
