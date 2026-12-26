/** Browser bundle entry: registers the three DSH slots and injects scoped styles. */
import styles from './styles.css'
import { DirectoryFlow } from './components/DirectoryFlow'
import { FooterButton } from './components/FooterButton'
import { OverlayHost } from './components/OverlayHost'
import { installLocale, type LocaleFace } from './i18n'
import { patchWorkspaceBrowser } from './workspace-browser-patch'
import { patchWorkspacePicker } from './workspace-picker-patch'

export const name = 'dsh-workspace-group-client'
export const inject = ['slots', 'locale']

interface SlotRegisterOptions {
  name: string
  id?: string
  order?: number
  priority?: number
}

interface SlotsService {
  register(options: SlotRegisterOptions, component: unknown): (() => void) | void
  inject(key: string, callback: () => (() => void) | void): (() => void) | void
  entriesOfSlot?: (key: string) => readonly { component: unknown }[]
  subscribe?: (key: string, listener: () => void) => () => void
  factory?: (name: string) => { component: unknown } | undefined
  subscribeFactory?: (name: string, listener: () => void) => () => void
}

interface ClientContext {
  slots: SlotsService
  locale?: LocaleFace
  effect?: (execute: () => (() => void) | void, label?: string) => unknown
}

const SLOT_REGISTRATIONS: Array<{ options: SlotRegisterOptions; component: unknown }> = [
  {
    options: { name: 'sidebar.footer.action', id: 'workspace-group.manage', order: 50 },
    component: FooterButton,
  },
  {
    options: { name: 'shell.overlay', id: 'workspace-group.overlay' },
    component: OverlayHost,
  },
  {
    options: { name: 'sidebar.workspaces.directoryFlow', id: 'workspace-group.create-flow', priority: -10 },
    component: DirectoryFlow,
  },
  {
    options: { name: 'conversation.hero.workspace.directoryFlow', id: 'workspace-group.create-flow.hero', priority: -10 },
    component: DirectoryFlow,
  },
  {
    options: { name: 'workspace.picker.directoryFlow', id: 'workspace-group.create-flow.picker', priority: -10 },
    component: DirectoryFlow,
  },
]

function injectStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  const existing = document.querySelector('style[data-dsh-workspace-group]')
  if (existing !== null) existing.remove()
  const style = document.createElement('style')
  style.setAttribute('data-dsh-workspace-group', '')
  const vendorCss = (globalThis as { __dshWorkspaceGroupVendorCss?: unknown }).__dshWorkspaceGroupVendorCss
  style.textContent = styles + (typeof vendorCss === 'string' ? vendorCss : '')
  document.head.appendChild(style)
  return () => {
    style.remove()
  }
}

function registerSlots(ctx: ClientContext): () => void {
  const disposers: Array<() => void> = []
  for (const entry of SLOT_REGISTRATIONS) {
    // A slot is only declarable by its owner plugin; inject() defers registration
    // until that owner has declared the slot (and re-runs if it relocates).
    const dispose = ctx.slots.inject(entry.options.name, () => ctx.slots.register(entry.options, entry.component))
    if (typeof dispose === 'function') disposers.push(dispose)
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch (error) {
        console.warn('[dsh-workspace-group] slot dispose failed', error)
      }
    }
  }
}

export function apply(ctx: ClientContext): void {
  const removeStyle = injectStyles()
  const disposeLocale = installLocale(ctx.locale)
  let disposeSlots: () => void = () => {}
  let disposeBrowserPatch: () => void = () => {}
  let disposePickerPatch: () => void = () => {}
  try {
    disposeSlots = registerSlots(ctx)
    disposeBrowserPatch = patchWorkspaceBrowser(ctx.slots)
    disposePickerPatch = patchWorkspacePicker(ctx.slots)
  } catch (error) {
    disposePickerPatch()
    disposeBrowserPatch()
    try { disposeSlots() } catch { /* ignore partial registration */ }
    removeStyle()
    if (typeof disposeLocale === 'function') disposeLocale()
    throw error
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      disposePickerPatch()
      disposeBrowserPatch()
      disposeSlots()
      if (typeof disposeLocale === 'function') disposeLocale()
      removeStyle()
    }, 'dsh-workspace-group: client slots and styles')
  }
}

export default { name, inject, apply }
