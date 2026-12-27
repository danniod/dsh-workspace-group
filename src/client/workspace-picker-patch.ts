/**
 * Runtime hand-off for the conversation workspace picker's collapsible workgroup sections.
 *
 * DSH 0.4.0-rc.1 registers `WorkspacePicker` in `conversation.hero.workspace` and
 * `WorkspacePickerFactory` as the `workspace.picker` Factory. Neither slot
 * exposes a grouping extension, so we swap their components for vendored
 * forks that share the same workgroup-space folding core.
 */
import { WorkspacePicker, WorkspacePickerFactory } from './vendor/ui-workspace/WorkspacePicker'
import { patchSlotComponentWithFork, WORKSPACE_BROWSER_FORK_MARKER, type SlotsPatchSurface } from './workspace-browser-patch-core'
import { patchPickerFactoryWithFork, type FactoryPatchSurface } from './workspace-picker-patch-core'

export type PickerPatchSurface = SlotsPatchSurface & FactoryPatchSurface

for (const fork of [WorkspacePicker, WorkspacePickerFactory]) {
  try {
    Object.defineProperty(fork, WORKSPACE_BROWSER_FORK_MARKER, { value: true })
  } catch {
    // A non-extensible component still works: identity is checked as well.
  }
}

/**
 * Swap the built-in conversation picker (and the shared Factory) for the
 * workgroup-space capable forks.
 * @param slots - the client slots service surface.
 * @returns disposer that stops watching and restores the original components.
 */
export function patchWorkspacePicker(slots: PickerPatchSurface): () => void {
  const disposeSlot = patchSlotComponentWithFork(slots, {
    slotKey: 'conversation.hero.workspace',
    builtinName: 'WorkspacePicker',
    fork: WorkspacePicker,
  })
  const disposeFactory = patchPickerFactoryWithFork(slots, WorkspacePickerFactory)
  return () => {
    disposeFactory()
    disposeSlot()
  }
}
