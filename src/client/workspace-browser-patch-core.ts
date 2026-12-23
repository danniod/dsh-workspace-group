/**
 * Runtime hand-off for the sidebar "Group by" extension (slot mechanics only;
 * the fork component is injected by workspace-browser-patch.ts).
 *
 * DSH 0.3.x hardcodes the workspace browser's grouping modes and exposes no
 * slot for the View options menu. We vendor the built-in WorkspaceBrowser
 * (MIT) with the two workgroup-space modes added, and swap the component of the
 * registered `sidebar.workspaces` occupant in place. The occupant keeps its
 * original entry (store, inject hooks, child-slot declarations and locale), so
 * every built-in affordance keeps working. Disposal restores the original
 * component before the plugin's styles and slots are torn down.
 */
export interface StoredEntryLike {
  component: unknown
}

export interface SlotsPatchSurface {
  entriesOfSlot?: (key: string) => readonly StoredEntryLike[]
  subscribe?: (key: string, listener: () => void) => () => void
  register?: (options: { name: string; id?: string; order?: number; priority?: number }, component: unknown) => (() => void) | void
}

type ComponentLike = { name?: string; [WORKSPACE_BROWSER_FORK_MARKER]?: boolean }

const SLOT_KEY = 'sidebar.workspaces'
/** Marks every dsh-workspace-group fork so a second instance never wraps it as "builtin". */
export const WORKSPACE_BROWSER_FORK_MARKER = Symbol.for('dsh-workspace-group.workspace-browser-fork')
let nudgeSeq = 0

function isBuiltinBrowser(entry: StoredEntryLike): boolean {
  const component = entry.component
  if (typeof component !== 'function') return false
  const candidate = component as ComponentLike
  if (candidate[WORKSPACE_BROWSER_FORK_MARKER] === true) return false
  return candidate.name === 'WorkspaceBrowser'
}

function isOurFork(entry: StoredEntryLike, fork: unknown): boolean {
  const component = entry.component
  if (component === fork) return true
  if (typeof component !== 'function') return false
  return (component as ComponentLike)[WORKSPACE_BROWSER_FORK_MARKER] === true
}

/**
 * Swap the built-in WorkspaceBrowser for the workgroup-space capable fork, and
 * restore it when the plugin is disposed so the live page never renders the
 * fork after its styles and slot registrations are torn down.
 * @param slots - the client slots service surface.
 * @param fork - the replacement WorkspaceBrowser component.
 * @returns disposer that stops watching and restores the original occupants.
 */
export function patchWorkspaceBrowserWithFork(slots: SlotsPatchSurface, fork: unknown): () => void {
  let stopped = false
  let unsubscribe: (() => void) | undefined
  const originals = new Map<StoredEntryLike, unknown>()

  if (typeof slots.entriesOfSlot !== 'function') {
    console.warn('[dsh-workspace-group] sidebar grouping unavailable: slots.entriesOfSlot is missing')
    return () => {}
  }

  // Public-API re-render nudge: a throwaway registration marks the slot dirty,
  // then leaves the ledger without ever occupying the winning cell. The
  // priority is far above built-in usage and varies per call to avoid clashes.
  const nudge = (): void => {
    if (typeof slots.register !== 'function') return
    try {
      const dispose = slots.register({ name: SLOT_KEY, priority: 1_000_000 + (++nudgeSeq) }, () => null)
      if (typeof dispose === 'function') dispose()
    } catch (error) {
      console.warn('[dsh-workspace-group] workspace browser re-render nudge failed', error)
    }
  }

  const attempt = (): void => {
    if (stopped) return
    let changed = false
    for (const entry of slots.entriesOfSlot?.(SLOT_KEY) ?? []) {
      if (isOurFork(entry, fork) || !isBuiltinBrowser(entry)) continue
      originals.set(entry, entry.component)
      entry.component = fork
      changed = true
    }
    if (changed) nudge()
  }

  const restore = (): void => {
    let changed = false
    for (const [entry, original] of originals) {
      if (entry.component === fork) {
        entry.component = original
        changed = true
      }
    }
    originals.clear()
    if (changed) nudge()
  }

  attempt()
  if (typeof slots.subscribe === 'function') {
    unsubscribe = slots.subscribe(SLOT_KEY, () => { attempt() })
  }
  return () => {
    if (stopped) return
    stopped = true
    unsubscribe?.()
    unsubscribe = undefined
    restore()
  }
}
