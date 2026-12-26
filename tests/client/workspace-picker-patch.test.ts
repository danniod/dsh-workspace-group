import { describe, expect, it, vi } from 'vitest'
import { patchSlotComponentWithFork, WORKSPACE_BROWSER_FORK_MARKER, type SlotsPatchSurface, type StoredEntryLike } from '../../src/client/workspace-browser-patch-core'
import { patchPickerFactoryWithFork, type FactoryDefinitionLike, type FactoryPatchSurface } from '../../src/client/workspace-picker-patch-core'

const BuiltinWorkspacePicker = function WorkspacePicker(): null { return null }
const BuiltinWorkspacePickerFactory = function WorkspacePickerFactory(): null { return null }
const ForkWorkspacePicker = function WorkspacePickerFork(): null { return null }
const ForkWorkspacePickerFactory = function WorkspacePickerFactoryFork(): null { return null }
Object.defineProperty(ForkWorkspacePicker, WORKSPACE_BROWSER_FORK_MARKER, { value: true })
Object.defineProperty(ForkWorkspacePickerFactory, WORKSPACE_BROWSER_FORK_MARKER, { value: true })

function pickerPatchSpec() {
  return { slotKey: 'conversation.hero.workspace', builtinName: 'WorkspacePicker', fork: ForkWorkspacePicker }
}

interface FakeSlots extends SlotsPatchSurface, FactoryPatchSurface {
  entries: StoredEntryLike[]
  factoryDefinition: FactoryDefinitionLike | undefined
  listeners: Array<() => void>
  factoryListeners: Array<() => void>
  nudges: Array<{ name: string; disposed: boolean }>
}

function fakeSlots(entries: StoredEntryLike[], definition: FactoryDefinitionLike | undefined = { component: BuiltinWorkspacePickerFactory }): FakeSlots {
  const listeners: Array<() => void> = []
  const factoryListeners: Array<() => void> = []
  const nudges: Array<{ name: string; disposed: boolean }> = []
  const slots = {
    entries, factoryDefinition: definition, listeners, factoryListeners, nudges,
    entriesOfSlot: (key) => (key === 'conversation.hero.workspace' ? entries : []),
    subscribe: (key, listener) => {
      if (key !== 'conversation.hero.workspace') return () => {}
      listeners.push(listener)
      return () => { const index = listeners.indexOf(listener); if (index !== -1) listeners.splice(index, 1) }
    },
    register: (options) => {
      const record = { name: options.name, disposed: false }
      nudges.push(record)
      return () => { record.disposed = true }
    },
    factory: (name: string) => (name === 'workspace.picker' ? slots.factoryDefinition : undefined),
    subscribeFactory: (name, listener) => {
      if (name !== 'workspace.picker') return () => {}
      factoryListeners.push(listener)
      return () => { const index = factoryListeners.indexOf(listener); if (index !== -1) factoryListeners.splice(index, 1) }
    },
  } as FakeSlots
  return slots
}

describe('conversation picker component swap', () => {
  it('swaps the built-in WorkspacePicker in place and restores it on dispose', () => {
    const entry = { component: BuiltinWorkspacePicker }
    const slots = fakeSlots([entry])
    const dispose = patchSlotComponentWithFork(slots, pickerPatchSpec())
    expect(entry.component).toBe(ForkWorkspacePicker)
    expect(slots.entries).toHaveLength(1)
    expect(slots.nudges).toHaveLength(1)
    expect(slots.nudges[0].disposed).toBe(true)
    dispose()
    expect(entry.component).toBe(BuiltinWorkspacePicker)
    expect(slots.nudges).toHaveLength(2)
  })

  it('picks up late registrations and leaves unrelated entries alone', () => {
    const other = function Other(): null { return null }
    const slots = fakeSlots([{ component: other }, { component: undefined }])
    const dispose = patchSlotComponentWithFork(slots, pickerPatchSpec())
    const late = { component: BuiltinWorkspacePicker }
    slots.entries.push(late)
    for (const listener of slots.listeners) listener()
    expect(late.component).toBe(ForkWorkspacePicker)
    expect(slots.entries[0].component).toBe(other)
    dispose()
    expect(late.component).toBe(BuiltinWorkspacePicker)
  })
})

describe('workspace.picker Factory swap', () => {
  it('swaps the built-in Factory component and restores it on dispose', () => {
    const definition = { component: BuiltinWorkspacePickerFactory }
    const slots = fakeSlots([], definition)
    const dispose = patchPickerFactoryWithFork(slots, ForkWorkspacePickerFactory)
    expect(definition.component).toBe(ForkWorkspacePickerFactory)
    dispose()
    expect(definition.component).toBe(BuiltinWorkspacePickerFactory)
    expect(slots.factoryListeners).toHaveLength(0)
  })

  it('picks up late Factory definitions and ignores unrelated ones', () => {
    const slots = fakeSlots([], undefined)
    const dispose = patchPickerFactoryWithFork(slots, ForkWorkspacePickerFactory)
    const unrelated = { component: BuiltinWorkspacePicker }
    slots.factoryDefinition = unrelated
    for (const listener of slots.factoryListeners) listener()
    expect(unrelated.component).toBe(BuiltinWorkspacePicker)
    const late = { component: BuiltinWorkspacePickerFactory }
    slots.factoryDefinition = late
    for (const listener of slots.factoryListeners) listener()
    expect(late.component).toBe(ForkWorkspacePickerFactory)
    dispose()
    expect(late.component).toBe(BuiltinWorkspacePickerFactory)
  })

  it('is a no-op without a factory surface and warns when slots surface is missing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() => patchPickerFactoryWithFork({}, ForkWorkspacePickerFactory)()).not.toThrow()
    expect(() => patchSlotComponentWithFork({}, pickerPatchSpec())()).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})
