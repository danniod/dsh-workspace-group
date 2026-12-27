/**
 * Runtime hand-off for the sidebar "Group by" extension.
 *
 * DSH 0.4.0-rc.1 hardcodes the workspace browser's grouping modes and exposes no
 * slot for the View options menu, so we swap the registered
 * `sidebar.workspaces` component for a vendored fork (see
 * workspace-browser-patch-core.ts for the slot mechanics).
 */
import { WorkspaceBrowser as GroupSpaceWorkspaceBrowser } from './vendor/ui-workspace/rows/WorkspaceBrowser'
import {
  patchWorkspaceBrowserWithFork, WORKSPACE_BROWSER_FORK_MARKER, type SlotsPatchSurface,
} from './workspace-browser-patch-core'

try {
  Object.defineProperty(GroupSpaceWorkspaceBrowser, WORKSPACE_BROWSER_FORK_MARKER, { value: true })
} catch {
  // A non-extensible component still works: identity is checked as well.
}

/**
 * Swap the built-in WorkspaceBrowser for the workgroup-space capable fork.
 * @returns disposer that stops watching and restores the original occupant.
 */
export function patchWorkspaceBrowser(slots: SlotsPatchSurface): () => void {
  return patchWorkspaceBrowserWithFork(slots, GroupSpaceWorkspaceBrowser)
}
