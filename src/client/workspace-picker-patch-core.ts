/** Runtime slot mechanics for the conversation picker swap (no React imports). */
import { WORKSPACE_BROWSER_FORK_MARKER } from './workspace-browser-patch-core'

export interface FactoryDefinitionLike {
  component: unknown
}

export interface FactoryPatchSurface {
  factory?: (name: string) => FactoryDefinitionLike | undefined
  subscribeFactory?: (name: string, listener: () => void) => () => void
}

/**
 * Swap the built-in `workspace.picker` Factory definition component in place.
 * New Factory mounts read the definition's component; disposal restores it.
 * @param slots - the client slots service surface.
 * @param fork - the replacement WorkspacePickerFactory component.
 * @returns disposer that stops watching and restores the original component.
 */
export function patchPickerFactoryWithFork(slots: FactoryPatchSurface, fork: unknown): () => void {
  if (typeof slots.factory !== 'function') return () => {}
  const FACTORY_NAME = 'workspace.picker'
  const originals = new Map<FactoryDefinitionLike, unknown>()
  let stopped = false
  const attempt = (): void => {
    if (stopped) return
    const definition = slots.factory?.(FACTORY_NAME)
    if (definition === undefined) return
    const component = definition.component
    if (component === fork || typeof component !== 'function') return
    const candidate = component as { name?: string; [WORKSPACE_BROWSER_FORK_MARKER]?: boolean }
    if (candidate[WORKSPACE_BROWSER_FORK_MARKER] === true || candidate.name !== 'WorkspacePickerFactory') return
    originals.set(definition, component)
    definition.component = fork
  }
  attempt()
  const unsubscribe = slots.subscribeFactory?.(FACTORY_NAME, attempt)
  return () => {
    if (stopped) return
    stopped = true
    unsubscribe?.()
    for (const [definition, original] of originals) {
      if (definition.component === fork) definition.component = original
    }
    originals.clear()
  }
}
