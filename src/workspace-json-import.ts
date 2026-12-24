/** Read-only import helpers: parse DSH workspace.json and derive group-space candidates. */
import path from 'node:path'
import { ERROR_CODES, type GroupSpaceRecord, type ImportCandidate, type ImportSkippedEntry, type WorkspaceSummary } from './contract.js'
import { GroupSpaceError } from './errors.js'
import { isFullyQualified, isSameOrDescendant } from './path-utils.js'

/** Parsed subset of DSH's storage-domain workspace.json. */
export interface WorkspaceJsonDocument {
  defaultWorkspaceId?: string
  workspaces: WorkspaceSummary[]
}

/** Parameters for deriving candidate group spaces from parsed workspaces. */
export interface ImportCandidateInput {
  workspaces: WorkspaceSummary[]
  defaultWorkspaceId?: string | undefined
  existingGroups: readonly GroupSpaceRecord[]
  /** Canonicalize a parent directory (typically fs.realpath); falls back to path.resolve on failure. */
  resolveDirectory(parent: string): Promise<string>
}

export interface ImportCandidateResult {
  candidates: ImportCandidate[]
  skipped: ImportSkippedEntry[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Parse a DSH storage-domain workspace.json without modifying it. */
export function parseWorkspaceJson(text: string): WorkspaceJsonDocument {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new GroupSpaceError(ERROR_CODES.IMPORT_SOURCE_INVALID, 'workspace.json 不是合法 JSON')
  }
  if (!isRecord(parsed) || !isRecord(parsed.tables) || !isRecord(parsed.tables.workspaces)) {
    throw new GroupSpaceError(ERROR_CODES.IMPORT_SOURCE_INVALID, '无法识别 workspace.json 结构（缺少 tables.workspaces）')
  }
  const global = isRecord(parsed.global) ? parsed.global : {}
  const defaultWorkspaceId = typeof global.defaultWorkspaceId === 'string' && global.defaultWorkspaceId !== ''
    ? global.defaultWorkspaceId
    : undefined
  const workspaces: WorkspaceSummary[] = []
  for (const [id, raw] of Object.entries(parsed.tables.workspaces)) {
    if (!isRecord(raw) || typeof raw.path !== 'string' || !isFullyQualified(raw.path)) continue
    const workspaceId = id
    const title = typeof raw.title === 'string' && raw.title !== '' ? raw.title : path.basename(raw.path) || raw.path
    const sessionIds = Array.isArray(raw.sessionIds)
      ? raw.sessionIds.filter((sessionId): sessionId is string => typeof sessionId === 'string')
      : []
    workspaces.push({ workspaceId, path: raw.path, title, sessionIds })
  }
  return { defaultWorkspaceId, workspaces }
}

/** Cluster workspaces by parent directory and filter out conflicts. */
export async function resolveImportCandidates(input: ImportCandidateInput): Promise<ImportCandidateResult> {
  const buckets = new Map<string, WorkspaceSummary[]>()
  const parentOfWorkspace = new Map<string, string>()
  for (const workspace of input.workspaces) {
    const rawParent = path.dirname(workspace.path)
    let parent: string
    try {
      parent = await input.resolveDirectory(rawParent)
    } catch {
      parent = path.resolve(rawParent)
    }
    parentOfWorkspace.set(workspace.workspaceId, parent)
    const list = buckets.get(parent) ?? []
    list.push(workspace)
    buckets.set(parent, list)
  }

  const skipped: ImportSkippedEntry[] = []
  const accepted: ImportCandidate[] = []
  const orderedPaths = [...buckets.keys()].sort((a, b) => a.length - b.length || a.localeCompare(b))

  for (const groupPath of orderedPaths) {
    const workspaces = buckets.get(groupPath) ?? []
    const conflict = input.existingGroups.find(group =>
      group.path === groupPath || isSameOrDescendant(group.path, groupPath) || isSameOrDescendant(groupPath, group.path))
    if (conflict !== undefined) {
      skipped.push({
        path: groupPath,
        reason: '与已有组空间「' + conflict.name + '」路径冲突',
        reasonCode: 'conflict',
        reasonName: conflict.name,
        workspaceCount: workspaces.length,
      })
      continue
    }
    const ancestor = accepted.find(candidate => isSameOrDescendant(candidate.path, groupPath))
    if (ancestor !== undefined) {
      skipped.push({
        path: groupPath,
        reason: '已包含在候选组空间「' + ancestor.name + '」中',
        reasonCode: 'covered',
        reasonName: ancestor.name,
        workspaceCount: workspaces.length,
      })
      continue
    }
    const defaultParent = input.defaultWorkspaceId === undefined
      ? undefined
      : parentOfWorkspace.get(input.defaultWorkspaceId)
    accepted.push({
      path: groupPath,
      name: path.basename(groupPath) || groupPath,
      workspaces,
      workspaceCount: workspaces.length,
      sessionCount: workspaces.reduce((sum, ws) => sum + ws.sessionIds.length, 0),
      isDefaultCandidate: defaultParent === groupPath,
    })
  }

  accepted.sort((a, b) => b.workspaceCount - a.workspaceCount || a.path.localeCompare(b.path))
  skipped.sort((a, b) => a.path.localeCompare(b.path))
  return { candidates: accepted, skipped }
}
