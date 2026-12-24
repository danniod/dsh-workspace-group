/** Shared, runtime-agnostic contract for the dsh-workspace-group plugin (Host + browser). */

export const PLUGIN_NAME = 'dsh-workspace-group'
export const PLUGIN_ID = 'dsh-workspace-group'
export const API_PREFIX = '/api/group-spaces'
export const STORAGE_DOMAIN = 'dsh_workspace_group'

/** Persisted group-space record (storage table `groups`). */
export interface GroupSpaceRecord {
  id: string
  name: string
  /** fs.realpath-normalized absolute directory path. */
  path: string
  archived: boolean
  createdAt: string
  updatedAt: string
}

/** Persisted global singleton for the domain. */
export interface GroupSpaceGlobal {
  defaultGroupSpaceId?: string
  lastPickerDirectory?: string
  /** True once the first-run import prompt has been confirmed or skipped. */
  importInitialized?: boolean
}

export interface WorkspaceSummary {
  workspaceId: string
  path: string
  title: string
  sessionIds: string[]
}

/** Projected group-space view returned to the browser. */
export interface GroupSpaceView extends GroupSpaceRecord {
  isDefault: boolean
  workspaces: WorkspaceSummary[]
  workspaceCount: number
  sessionCount: number
}

export interface GroupSpacesSnapshot {
  groups: GroupSpaceView[]
  defaultGroupSpaceId?: string
  lastPickerDirectory?: string
  importInitialized?: boolean
}

export interface PickerEntry {
  name: string
  path: string
}

export interface PickerListing {
  path: string
  parent: string | null
  home: string
  entries: PickerEntry[]
  truncated: boolean
}

export type RemoveMode = 'delete-sessions' | 'keep-ungrouped'
export type BatchOp = 'archive' | 'unarchive' | 'remove' | 'delete'

export interface MoveResult {
  from: string
  to: string
  crossDisk: boolean
  affectedWorkspaces: number
  ungroupedSessions: number
}

export interface RemoveResult {
  id: string
  deletedSessions: number
  keptUngroupedSessions: number
}

export interface DeleteResult {
  id: string
  deletedSessions: number
  deletedPath: string
}

export interface BatchFailure {
  id: string
  code: string
  message: string
}

export interface BatchResult {
  op: BatchOp
  succeeded: string[]
  failed: BatchFailure[]
}

/** One candidate group space derived from a parent directory in workspace.json. */
export interface ImportCandidate {
  path: string
  name: string
  workspaces: WorkspaceSummary[]
  workspaceCount: number
  sessionCount: number
  isDefaultCandidate: boolean
}

/** A workspace.json parent directory that cannot be imported. */
export interface ImportSkippedEntry {
  path: string
  /** Legacy Chinese reason kept for API compatibility; clients localize via reasonCode. */
  reason: string
  reasonCode?: 'conflict' | 'covered'
  reasonName?: string
  workspaceCount: number
}

/** Preview of an import from a DSH workspace.json file. */
export interface ImportPreview {
  sourcePath: string
  exists: boolean
  totalWorkspaces: number
  candidates: ImportCandidate[]
  skipped: ImportSkippedEntry[]
}

/** A group space created by an import. */
export interface ImportCreatedGroup {
  id: string
  name: string
  path: string
  workspaceCount: number
  sessionCount: number
}

/** Outcome of an import run. */
export interface ImportResult {
  sourcePath: string
  exists: boolean
  totalWorkspaces: number
  importedWorkspaces: number
  created: ImportCreatedGroup[]
  skipped: ImportSkippedEntry[]
  defaultGroupSpaceId?: string
}

export interface ImportRequest {
  path?: string
}

export interface CreateGroupRequest {
  path: string
  name?: string
}

export interface UpdateGroupRequest {
  name?: string
  archived?: boolean
  setDefault?: boolean
}

export interface MoveGroupRequest {
  targetPath: string
  confirmCrossDisk?: boolean
}

export interface RemoveGroupRequest {
  mode: RemoveMode
}

export interface DeleteGroupRequest {
  confirm?: boolean
}

export interface BatchRequest {
  op: BatchOp
  ids: string[]
  mode?: RemoveMode
  confirm?: boolean
}

export interface CreateWorkspaceRequest {
  dirName: string
  displayName: string
}

export interface PickerMkdirRequest {
  parent: string
  name: string
}

export interface ApiErrorBody {
  error: {
    code: string
    message: string
    details?: unknown
  }
}

export const ERROR_CODES = {
  INVALID_REQUEST: 'invalid-request',
  GROUP_NOT_FOUND: 'group-not-found',
  GROUP_PATH_INVALID: 'group-path-invalid',
  GROUP_PATH_CONFLICT: 'group-path-conflict',
  WORKSPACE_NAME_INVALID: 'workspace-name-invalid',
  WORKSPACE_PATH_INVALID: 'workspace-path-invalid',
  MOVE_TARGET_IN_SOURCE: 'move-target-in-source',
  CROSS_DISK_CONFIRM_REQUIRED: 'cross-disk-confirm-required',
  CONFIRM_REQUIRED: 'confirm-required',
  BATCH_LIMIT_EXCEEDED: 'batch-limit-exceeded',
  IMPORT_SOURCE_INVALID: 'import-source-invalid',
  INTERNAL_ERROR: 'internal-error',
} as const

export type ErrorCode = typeof ERROR_CODES[keyof typeof ERROR_CODES]

export interface PluginConfig {
  defaultPickerDirectory: string
  rememberLastPickerDirectory: boolean
  batchOperationLimit: number
}

export const CONFIG_DEFAULTS: PluginConfig = {
  defaultPickerDirectory: '~',
  rememberLastPickerDirectory: true,
  batchOperationLimit: 100,
}

export type GroupByMode = 'workspace' | 'workspace-tree' | 'flat' | 'group-space'
