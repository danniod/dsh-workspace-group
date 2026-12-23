import { describe, expect, it, vi } from 'vitest'
import {
  patchWorkspaceBrowserWithFork, WORKSPACE_BROWSER_FORK_MARKER,
  type SlotsPatchSurface, type StoredEntryLike,
} from '../../src/client/workspace-browser-patch-core'

// The built-in occupant is recognized by its component function name.
const BuiltinWorkspaceBrowser = function WorkspaceBrowser(): null {
  return null
}

const ForkWorkspaceBrowser = function WorkspaceBrowserFork(): null {
  return null
}
Object.defineProperty(ForkWorkspaceBrowser, WORKSPACE_BROWSER_FORK_MARKER, { value: true })

interface FakeSlots extends SlotsPatchSurface {
  entries: StoredEntryLike[]
  listeners: Array<() => void>
  nudges: Array<{ name: string; priority?: number; disposed: boolean }>
}

function fakeSlots(entries: StoredEntryLike[]): FakeSlots {
  const listeners: Array<() => void> = []
  const nudges: Array<{ name: string; priority?: number; disposed: boolean }> = []
  return {
    entries,
    listeners,
    nudges,
    entriesOfSlot: (key) => (key === 'sidebar.workspaces' ? entries : []),
    subscribe: (key, listener) => {
      if (key !== 'sidebar.workspaces') return () => {}
      listeners.push(listener)
      return () => {
        const index = listeners.indexOf(listener)
        if (index !== -1) listeners.splice(index, 1)
      }
    },
    register: (options) => {
      const record = { name: options.name, priority: options.priority, disposed: false }
      nudges.push(record)
      return () => {
        record.disposed = true
      }
    },
  }
}

describe('patchWorkspaceBrowserWithFork', () => {
  it('swaps the built-in WorkspaceBrowser in place, preserves the entry, and nudges the slot', () => {
    const entry = { component: BuiltinWorkspaceBrowser }
    const slots = fakeSlots([entry])
    const dispose = patchWorkspaceBrowserWithFork(slots, ForkWorkspaceBrowser)

    expect(entry.component).toBe(ForkWorkspaceBrowser)
    expect(slots.entries).toHaveLength(1)
    expect(slots.nudges).toHaveLength(1)
    expect(slots.nudges[0].name).toBe('sidebar.workspaces')
    expect(slots.nudges[0].disposed).toBe(true)
    dispose()
  })

  it('restores the original component and nudges again on dispose', () => {
    const entry = { component: BuiltinWorkspaceBrowser }
    const slots = fakeSlots([entry])
    const dispose = patchWorkspaceBrowserWithFork(slots, ForkWorkspaceBrowser)

    dispose()

    expect(entry.component).toBe(BuiltinWorkspaceBrowser)
    expect(slots.nudges).toHaveLength(2)
    expect(slots.nudges.every(record => record.disposed)).toBe(true)
    expect(slots.listeners).toHaveLength(0)
  })

  it('is idempotent: a second patch does not wrap the fork again and its disposer leaves the first owner', () => {
    const entry = { component: BuiltinWorkspaceBrowser }
    const slots = fakeSlots([entry])
    const disposeFirst = patchWorkspaceBrowserWithFork(slots, ForkWorkspaceBrowser)
    const disposeSecond = patchWorkspaceBrowserWithFork(slots, ForkWorkspaceBrowser)

    expect(entry.component).toBe(ForkWorkspaceBrowser)
    expect(slots.nudges).toHaveLength(1)

    disposeSecond()
    expect(entry.component).toBe(ForkWorkspaceBrowser)
    disposeFirst()
    expect(entry.component).toBe(BuiltinWorkspaceBrowser)
  })

  it('picks up a built-in occupant registered after the patch through subscribe', () => {
    const slots = fakeSlots([])
    const dispose = patchWorkspaceBrowserWithFork(slots, ForkWorkspaceBrowser)
    const lateEntry = { component: BuiltinWorkspaceBrowser }
    slots.entries.push(lateEntry)

    for (const listener of slots.listeners) listener()

    expect(lateEntry.component).toBe(ForkWorkspaceBrowser)
    dispose()
    expect(lateEntry.component).toBe(BuiltinWorkspaceBrowser)
  })

  it('leaves unrelated occupants untouched', () => {
    const originalOther = function OtherWidget(): null { return null }
    const other = { component: originalOther }
    const named = { component: undefined as unknown }
    const entry = { component: BuiltinWorkspaceBrowser }
    const slots = fakeSlots([other, named, entry])
    const dispose = patchWorkspaceBrowserWithFork(slots, ForkWorkspaceBrowser)

    expect(other.component).toBe(originalOther)
    expect(named.component).toBeUndefined()
    expect(entry.component).toBe(ForkWorkspaceBrowser)
    dispose()
    expect(other.component).toBe(originalOther)
    expect(entry.component).toBe(BuiltinWorkspaceBrowser)
  })

  it('warns and returns a harmless disposer when entriesOfSlot is unavailable', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const dispose = patchWorkspaceBrowserWithFork({}, ForkWorkspaceBrowser)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(() => dispose()).not.toThrow()
    warn.mockRestore()
  })

  it('does not throw when the nudge registration fails', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const entry = { component: BuiltinWorkspaceBrowser }
    const slots = fakeSlots([entry])
    slots.register = () => { throw new Error('priority conflict') }
    const dispose = patchWorkspaceBrowserWithFork(slots, ForkWorkspaceBrowser)
    expect(entry.component).toBe(ForkWorkspaceBrowser)
    expect(warn).toHaveBeenCalledTimes(1)
    dispose()
    warn.mockRestore()
  })
})
