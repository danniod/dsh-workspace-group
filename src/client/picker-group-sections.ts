/** Pure projection used by the conversation workspace picker's collapsible workgroup sections. */
import type { GroupSpacesSnapshot } from '../contract'
import { GROUP_SPACE_SECTION_PREFIX, planGroupSpaceSections } from './group-space-sections'

/** Minimal workspace row needed for group-space membership and display. */
export interface PickerWorkspaceRow {
  id: string
  title: string
  path: string
  suffix?: string
}

/** One rendered collapsible section inside the picker menu. */
export interface PickerGroupSection {
  /** Stable key from `group-space-sections.ts` (also the persistence key). */
  key: string
  /** Display label; empty asks the renderer to use its localized ungrouped label. */
  label: string
  /** Workspace rows in browser order. */
  rows: PickerWorkspaceRow[]
}

/** One planned row in the picker's flat `MenuEntry` list. */
export type PickerMenuPlan =
  | { kind: 'header'; sectionKey: string; label: string; count: number; expanded: boolean }
  | { kind: 'workspace'; row: PickerWorkspaceRow }

/** MenuEntry id prefix for collapsible group headers (never collides with workspace ids). */
export const PICKER_GROUP_HEADER_PREFIX = '::group:'
export const PICKER_COLLAPSED_STORAGE_KEY = 'dsh-workspace-group.picker.collapsed'

/** MenuEntry id for one collapsible group header. */
export function pickerGroupHeaderId(sectionKey: string): string {
  return PICKER_GROUP_HEADER_PREFIX + sectionKey
}

/** Return the section key when `id` is a group header, otherwise undefined. */
export function pickerGroupHeaderKey(id: string): string | undefined {
  return id.startsWith(PICKER_GROUP_HEADER_PREFIX)
    ? id.slice(PICKER_GROUP_HEADER_PREFIX.length)
    : undefined
}

/**
 * Partition browser-ordered picker rows into workgroup sections.
 * @param rows - workspace rows in browser order.
 * @param snapshot - group-space snapshot from the plugin store (null while loading).
 * @returns sections in host group order with the ungrouped bucket last, or null when no groups exist.
 */
export function planPickerGroupSections(
  rows: readonly PickerWorkspaceRow[],
  snapshot: GroupSpacesSnapshot | null,
): PickerGroupSection[] | null {
  const groups = snapshot?.groups ?? []
  if (groups.length === 0) return null
  const plans = planGroupSpaceSections(
    rows.map(row => ({ workspaceId: row.id, path: row.path })),
    groups,
    'flat',
  )
  const byId = new Map(rows.map(row => [row.id, row]))
  return plans.map(plan => ({
    key: plan.key,
    label: plan.label,
    rows: plan.workspaceIds
      .map(id => byId.get(id))
      .filter((row): row is PickerWorkspaceRow => row !== undefined),
  }))
}

/**
 * Flatten sections into menu rows, honouring collapsed state.
 * Search results always render flat so a query is never hidden by a folded group.
 * @param rows - browser-ordered workspace rows (already filtered when searching).
 * @param sections - grouped sections, or null for the plain flat list.
 * @param collapsed - section keys whose workspace rows are hidden.
 * @param query - active search text.
 */
export function planPickerMenuRows(
  rows: readonly PickerWorkspaceRow[],
  sections: readonly PickerGroupSection[] | null,
  collapsed: ReadonlySet<string>,
  query: string,
): PickerMenuPlan[] {
  if (sections === null || query.trim() !== '') {
    return rows.map(row => ({ kind: 'workspace', row }))
  }
  const plans: PickerMenuPlan[] = []
  for (const section of sections) {
    const expanded = !collapsed.has(section.key)
    plans.push({
      kind: 'header',
      sectionKey: section.key,
      label: section.label,
      count: section.rows.length,
      expanded,
    })
    if (expanded) {
      for (const row of section.rows) plans.push({ kind: 'workspace', row })
    }
  }
  return plans
}

/** Restore collapsed section keys from browser storage (best effort). */
export function loadPickerCollapsed(storage?: Pick<Storage, 'getItem'>): Set<string> {
  const store = storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage)
  if (store === undefined) return new Set<string>()
  try {
    const raw = store.getItem(PICKER_COLLAPSED_STORAGE_KEY)
    if (raw === null) return new Set<string>()
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set<string>()
    return new Set(parsed.filter(
      (key): key is string => typeof key === 'string' && key.startsWith(GROUP_SPACE_SECTION_PREFIX),
    ))
  } catch {
    return new Set<string>()
  }
}

/** Persist collapsed section keys (best effort; storage quota/private mode is non-fatal). */
export function savePickerCollapsed(
  collapsed: ReadonlySet<string>,
  storage?: Pick<Storage, 'setItem'>,
): void {
  const store = storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage)
  if (store === undefined) return
  try {
    store.setItem(PICKER_COLLAPSED_STORAGE_KEY, JSON.stringify([...collapsed]))
  } catch {
    // Collapse state is a convenience, never a blocker for picking a workspace.
  }
}
