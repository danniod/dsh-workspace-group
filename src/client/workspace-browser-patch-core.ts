/**
 * Runtime hand-off for the built-in component swaps (slot mechanics only;
 * the fork components are injected by workspace-browser-patch.ts and
 * workspace-picker-patch.ts).
 *
 * DSH 0.4.0-rc.1 hardcodes the workspace browser's grouping modes and the hero
 * picker's flat workspace list, and exposes no slot to replace their
 * components. We vendor the built-in packages (MIT) with workgroup-space
 * support added, and swap the component of the registered occupants in
 * place. An entry keeps its original store/inject/children and locale
 * seat, so every built-in affordance keeps working. Disposal restores the
 * original component before the plugin's styles and slots are torn down.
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

/** Marks every dsh-workspace-group fork so a second instance never wraps it as "builtin". */
export const WORKSPACE_BROWSER_FORK_MARKER = Symbol.for('dsh-workspace-group.workspace-browser-fork')
let nudgeSeq = 0

/** Swap configuration for one built-in slot occupant. */
export interface SlotForkSpec {
  /** Slot key whose occupant is replaced (e.g. `sidebar.workspaces`). */
  slotKey: string
  /** Name of the built-in component function to match. */
  builtinName: string
  /** Replacement component (marked with WORKSPACE_BROWSER_FORK_MARKER). */
  fork: unknown
}

function isBuiltin(entry: StoredEntryLike, builtinName: string): boolean {
  const component = entry.component
  if (typeof component !== 'function') return false
  const candidate = component as ComponentLike
  if (candidate[WORKSPACE_BROWSER_FORK_MARKER] === true) return false
  return candidate.name === builtinName
}

function isOurFork(entry: StoredEntryLike, fork: unknown): boolean {
  const component = entry.component
  if (component === fork) return true
  if (typeof component !== 'function') return false
  return (component as ComponentLike)[WORKSPACE_BROWSER_FORK_MARKER] === true
}

/**
 * Swap one built-in slot component for a workgroup-space aware fork, and
 * restore it when the plugin is disposed so the live page never renders the
 * fork after its styles and slots are torn down.
 * @param slots - the client slots service surface.
 * @param spec - slot key, built-in component name and fork component.
 * @returns disposer that stops watching and restores the original occupants.
 */
export function patchSlotComponentWithFork(slots: SlotsPatchSurface, spec: SlotForkSpec): () => void {
  let stopped = false
  let unsubscribe: (() => void) | undefined
  const originals = new Map<StoredEntryLike, unknown>()

  if (typeof slots.entriesOfSlot !== 'function') {
    console.warn('[dsh-workspace-group] component swap unavailable: slots.entriesOfSlot is missing')
    return () => {}
  }

  // Public-API re-render nudge: a throwaway registration marks the slot dirty,
  // then leaves the ledger without ever occupying the winning cell. The
  // priority is far above built-in usage and varies per call to avoid clashes.
  const nudge = (): void => {
    if (typeof slots.register !== 'function') return
    try {
      const dispose = slots.register({ name: spec.slotKey, priority: 1_000_000 + (++nudgeSeq) }, () => null)
      if (typeof dispose === 'function') dispose()
    } catch (error) {
      console.warn('[dsh-workspace-group] slot re-render nudge failed', error)
    }
  }

  const attempt = (): void => {
    if (stopped) return
    let changed = false
    for (const entry of slots.entriesOfSlot?.(spec.slotKey) ?? []) {
      if (isOurFork(entry, spec.fork) || !isBuiltin(entry, spec.builtinName)) continue
      originals.set(entry, entry.component)
      entry.component = spec.fork
      changed = true
    }
    if (changed) nudge()
  }

  const restore = (): void => {
    let changed = false
    for (const [entry, original] of originals) {
      if (entry.component === spec.fork) {
        entry.component = original
        changed = true
      }
    }
    originals.clear()
    if (changed) nudge()
  }

  attempt()
  if (typeof slots.subscribe === 'function') {
    unsubscribe = slots.subscribe(spec.slotKey, () => { attempt() })
  }
  return () => {
    if (stopped) return
    stopped = true
    unsubscribe?.()
    unsubscribe = undefined
    restore()
  }
}

/**
 * Swap the built-in WorkspaceBrowser for the workgroup-space capable fork.
 * @param slots - the client slots service surface.
 * @param fork - the replacement WorkspaceBrowser component.
 * @returns disposer that stops watching and restores the original occupants.
 */
export function patchWorkspaceBrowserWithFork(slots: SlotsPatchSurface, fork: unknown): () => void {
  return patchSlotComponentWithFork(slots, {
    slotKey: 'sidebar.workspaces',
    builtinName: 'WorkspaceBrowser',
    fork,
  })
}
