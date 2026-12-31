/** Pure projection used by the sidebar's "By workgroup" and "Workgroup tree" views. */
import type { GroupSpaceView } from '../contract'

/** Minimal workspace projection needed for group-space membership and nesting. */
export interface GroupWorkspaceRef {
  workspaceId: string
  path: string
}

/** One rendered group-space section inside the sidebar tree. */
export interface GroupSpaceSectionPlan {
  /** Stable expansion key persisted in the workspace view store. */
  key: string
  /** Owning group space id; undefined for the ungrouped bucket. */
  groupSpaceId?: string
  /** Display label; empty asks the renderer to use its localized ungrouped label. */
  label: string
  /** Workspace ids assigned to this section, in browser order. */
  workspaceIds: string[]
  /** Workspace id -> parent workspace id, for tree nesting inside this section only. */
  parentOf: Record<string, string>
}

export const GROUP_SPACE_SECTION_PREFIX = 'gs:'
export const UNGROUPED_SECTION_KEY = 'gs:__ungrouped__'

/** Persisted expansion key for one group-space section. */
export function groupSpaceSectionKey(groupSpaceId: string): string {
  return GROUP_SPACE_SECTION_PREFIX + groupSpaceId
}

/** Group space id carried by a section key; undefined for the ungrouped or derived bucket. */
export function groupSpaceIdFromSectionKey(key: string): string | undefined {
  return key === UNGROUPED_SECTION_KEY || !key.startsWith(GROUP_SPACE_SECTION_PREFIX)
    ? undefined
    : key.slice(GROUP_SPACE_SECTION_PREFIX.length)
}

/**
 * Normalize separators without treating POSIX backslashes as separators.
 * Windows paths are lowercased because their filesystems compare case-insensitively
 * (matching host `path.win32.relative` semantics).
 */
function folderPath(path: string): string {
  const windows = /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')
  const normalized = windows ? path.replaceAll('\\', '/').toLowerCase() : path
  return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized
}

/** Whether directory `dir` is `target` itself or one of its ancestors. */
export function isSameOrDescendant(dir: string, target: string): boolean {
  const root = folderPath(dir)
  const child = folderPath(target)
  if (root === child) return true
  return child.startsWith(root === '/' ? root : root + '/')
}

/** Nearest registered workspace ancestor strictly above `workspace` within the candidate set. */
export function owningWorkspaceParent(
  workspace: GroupWorkspaceRef,
  candidates: readonly GroupWorkspaceRef[],
): string | undefined {
  const child = folderPath(workspace.path)
  let owner: string | undefined
  let length = -1
  for (const candidate of candidates) {
    if (candidate.workspaceId === workspace.workspaceId) continue
    const root = folderPath(candidate.path)
    if (root === child || !child.startsWith(root === '/' ? root : root + '/')) continue
    if (root.length > length) {
      owner = candidate.workspaceId
      length = root.length
    }
  }
  return owner
}

/** Resolve the owning group space: longest containing directory, then explicit snapshot membership. */
export function resolveGroupSpaceId(
  workspace: GroupWorkspaceRef,
  groups: readonly GroupSpaceView[],
): string | undefined {
  let owner: GroupSpaceView | undefined
  let length = -1
  for (const group of groups) {
    if (!isSameOrDescendant(group.path, workspace.path)) continue
    const size = folderPath(group.path).length
    if (size > length) {
      owner = group
      length = size
    }
  }
  if (owner !== undefined) return owner.id
  return groups.find(group => group.workspaces.some(member => member.workspaceId === workspace.workspaceId))?.id
}

/**
 * Partition workspaces into group-space sections.
 * @param workspaces - browser-ordered workspaces.
 * @param groups - group-space snapshot groups in host order.
 * @param mode - `flat` keeps workspaces flat per section; `tree` nests workspaces inside their section.
 * @returns one section per group space in host order with a non-empty ungrouped bucket last.
 */
export function planGroupSpaceSections(
  workspaces: readonly GroupWorkspaceRef[],
  groups: readonly GroupSpaceView[],
  mode: 'flat' | 'tree',
): GroupSpaceSectionPlan[] {
  const plans: GroupSpaceSectionPlan[] = groups.map(group => ({
    key: groupSpaceSectionKey(group.id),
    groupSpaceId: group.id,
    label: group.name,
    workspaceIds: [] as string[],
    parentOf: {} as Record<string, string>,
  }))
  const byGroupId = new Map(plans.map(plan => [plan.groupSpaceId as string, plan]))
  const ungrouped: GroupWorkspaceRef[] = []
  for (const workspace of workspaces) {
    const owner = resolveGroupSpaceId(workspace, groups)
    const plan = owner === undefined ? undefined : byGroupId.get(owner)
    if (plan !== undefined) plan.workspaceIds.push(workspace.workspaceId)
    else ungrouped.push(workspace)
  }
  // Created group spaces stay in the sidebar even when they have no workspaces
  // yet; only the derived ungrouped bucket is omitted when empty.
  const visible = plans
  if (ungrouped.length > 0) {
    visible.push({
      key: UNGROUPED_SECTION_KEY,
      label: '',
      workspaceIds: ungrouped.map(workspace => workspace.workspaceId),
      parentOf: {},
    })
  }
  // Archived group spaces keep their section in the sidebar: archiving only
  // hides a group from the default management-panel list, it never detaches
  // its workspaces. The sidebar follows workspace membership, not archive state.
  if (mode === 'tree') {
    const byId = new Map(workspaces.map(workspace => [workspace.workspaceId, workspace]))
    for (const plan of visible) {
      const members = plan.workspaceIds
        .map(id => byId.get(id))
        .filter((workspace): workspace is GroupWorkspaceRef => workspace !== undefined)
      for (const workspace of members) {
        const parent = owningWorkspaceParent(workspace, members)
        if (parent !== undefined) plan.parentOf[workspace.workspaceId] = parent
      }
    }
  }
  return visible
}

/** One rendered section bucket: its expansion key, label and root groups in browser order. */
export interface GroupSpaceSectionBucket<T> {
  key: string
  label: string
  groups: T[]
}

/**
 * Assign rendered root groups to section buckets.
 *
 * Root groups are the tree's actual roots: a workspace whose parent group was
 * dropped (for example by the archived-only filter) is re-homed as a root by
 * the tree builder, so assigning by membership — not by re-deriving parents —
 * keeps it in its own workgroup-space section and never renders it twice.
 * Roots that belong to no section (stray ungrouped sessions and workspaces
 * outside every group) go to the ungrouped bucket, which is ordered last.
 */
export function assignRootGroupsToSections<T extends { key: string }>(
  rootGroups: readonly T[],
  sections: readonly GroupSpaceSectionPlan[],
): Array<GroupSpaceSectionBucket<T>> {
  const ownerByWorkspace = new Map<string, string>()
  const labels = new Map<string, string>()
  const order: string[] = []
  for (const section of sections) {
    if (!labels.has(section.key)) {
      labels.set(section.key, section.label)
      order.push(section.key)
    }
    for (const id of section.workspaceIds) {
      if (!ownerByWorkspace.has(id)) ownerByWorkspace.set(id, section.key)
    }
  }
  const buckets = new Map<string, GroupSpaceSectionBucket<T>>()
  for (const group of rootGroups) {
    const key = ownerByWorkspace.get(group.key) ?? UNGROUPED_SECTION_KEY
    let bucket = buckets.get(key)
    if (bucket === undefined) {
      bucket = { key, label: labels.get(key) ?? '', groups: [] }
      buckets.set(key, bucket)
    }
    bucket.groups.push(group)
  }
  const ordered: Array<GroupSpaceSectionBucket<T>> = []
  for (const key of order) {
    let bucket = buckets.get(key)
    if (bucket === undefined) {
      // The derived ungrouped bucket is only shown when something belongs to it.
      if (key === UNGROUPED_SECTION_KEY) continue
      // Empty group-space sections still render their header.
      bucket = { key, label: labels.get(key) ?? '', groups: [] }
      buckets.set(key, bucket)
    }
    ordered.push(bucket)
    buckets.delete(key)
  }
  // Leftover buckets: the ungrouped bucket (always last) and any section that
  // only materialized through root groups not present in the plan.
  for (const bucket of buckets.values()) ordered.push(bucket)
  return ordered
}
