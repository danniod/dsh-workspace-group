/** Shared, runtime-agnostic contract for the dsh-workspace-group plugin. */

export const PLUGIN_NAME = 'dsh-workspace-group'
export const PLUGIN_ID = 'dsh-workspace-group'
export const API_PREFIX = '/api/group-spaces'
export const STORAGE_DOMAIN = 'dshWorkspaceGroup'

export interface GroupSpaceRecord {
  id: string
  name: string
  path: string
  archived: boolean
  createdAt: string
  updatedAt: string
}

export interface GroupSpaceGlobal {
  defaultGroupSpaceId?: string
  lastPickerDirectory?: string
}

export type GroupByMode = 'workspace' | 'workspace-tree' | 'flat' | 'group-space'

export interface GroupSpaceView extends GroupSpaceRecord {
  workspaceCount: number
  sessionCount: number
  isDefault: boolean
}

export interface MoveResult {
  from: string
  to: string
  crossDisk: boolean
  affectedWorkspaces: number
  ungroupedSessions: number
}

export interface RemoveResult {
  removed: string[]
  deletedSessions: number
  keptUngroupedSessions: number
}

export interface DeleteResult {
  deleted: string[]
  deletedSessions: number
}

export interface BatchResult {
  op: BatchOp
  succeeded: string[]
  failed: { id: string; message: string }[]
}

export type BatchOp = 'archive' | 'unarchive' | 'remove' | 'delete'
export type RemoveMode = 'delete-sessions' | 'keep-ungrouped'
