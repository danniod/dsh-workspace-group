import { describe, expect, it } from 'vitest'
import type { GroupSpacesSnapshot } from '../../src/contract'
import {
  loadPickerCollapsed, PICKER_COLLAPSED_STORAGE_KEY, pickerGroupHeaderId,
  pickerGroupHeaderKey, planPickerGroupSections, planPickerMenuRows,
  savePickerCollapsed, type PickerWorkspaceRow,
} from '../../src/client/picker-group-sections'

function group(id: string, name: string, path: string): GroupSpacesSnapshot['groups'][number] {
  return {
    id, name, path, archived: false, isDefault: false,
    workspaces: [], workspaceCount: 0, sessionCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

const rows: PickerWorkspaceRow[] = [
  { id: 'w1', title: 'Alpha', path: '/g1/alpha' },
  { id: 'w2', title: 'Beta', path: '/g1/beta' },
  { id: 'w3', title: 'Gamma', path: '/g2/gamma' },
  { id: 'w4', title: 'Loose', path: '/other/loose' },
]

const snapshot: GroupSpacesSnapshot = { groups: [group('g1', 'Group One', '/g1'), group('g2', 'Group Two', '/g2')] }

describe('pickerGroupHeaderId', () => {
  it('round-trips section keys and ignores workspace ids', () => {
    expect(pickerGroupHeaderKey(pickerGroupHeaderId('gs:g1'))).toBe('gs:g1')
    expect(pickerGroupHeaderKey('w1')).toBeUndefined()
    expect(pickerGroupHeaderKey('::add-workspace')).toBeUndefined()
  })
})

describe('planPickerGroupSections', () => {
  it('returns null when there are no group spaces', () => {
    expect(planPickerGroupSections(rows, null)).toBeNull()
    expect(planPickerGroupSections(rows, { groups: [] })).toBeNull()
  })

  it('keeps host group order and puts ungrouped workspaces last', () => {
    const sections = planPickerGroupSections(rows, snapshot)
    expect(sections).not.toBeNull()
    expect(sections?.map(section => [section.key, section.label, section.rows.map(row => row.id)])).toEqual([
      ['gs:g1', 'Group One', ['w1', 'w2']],
      ['gs:g2', 'Group Two', ['w3']],
      ['gs:__ungrouped__', '', ['w4']],
    ])
  })
})

describe('planPickerMenuRows', () => {
  it('keeps the flat list when no groups are available', () => {
    expect(planPickerMenuRows(rows, null, new Set(), '')).toEqual(rows.map(row => ({ kind: 'workspace', row })))
  })

  it('emits headers with counts and workspace rows when expanded', () => {
    const sections = planPickerGroupSections(rows, snapshot)
    const plans = planPickerMenuRows(rows, sections, new Set(), '')
    expect(plans.filter(plan => plan.kind === 'header')).toEqual([
      { kind: 'header', sectionKey: 'gs:g1', label: 'Group One', count: 2, expanded: true },
      { kind: 'header', sectionKey: 'gs:g2', label: 'Group Two', count: 1, expanded: true },
      { kind: 'header', sectionKey: 'gs:__ungrouped__', label: '', count: 1, expanded: true },
    ])
    expect(plans.filter(plan => plan.kind === 'workspace').map(plan => plan.row.id)).toEqual(['w1', 'w2', 'w3', 'w4'])
  })

  it('hides only the collapsed section rows and keeps its header', () => {
    const sections = planPickerGroupSections(rows, snapshot)
    const plans = planPickerMenuRows(rows, sections, new Set(['gs:g1']), '')
    expect(plans.filter(plan => plan.kind === 'header').map(plan => plan.kind === 'header' ? [plan.sectionKey, plan.expanded] : null)).toEqual([
      ['gs:g1', false], ['gs:g2', true], ['gs:__ungrouped__', true],
    ])
    expect(plans.filter(plan => plan.kind === 'workspace').map(plan => plan.row.id)).toEqual(['w3', 'w4'])
  })

  it('flattens matching rows during search so folding never hides results', () => {
    const sections = planPickerGroupSections(rows, snapshot)
    const matching = [rows[0], rows[3]]
    expect(planPickerMenuRows(matching, sections, new Set(sections.map(section => section.key)), 'loose'))
      .toEqual(matching.map(row => ({ kind: 'workspace', row })))
  })
})

describe('collapse persistence', () => {
  function fakeStorage(initial: Record<string, string> = {}, throws = false) {
    const data = new Map(Object.entries(initial))
    return {
      data,
      getItem(key: string) { if (throws) throw new Error('denied'); return data.get(key) ?? null },
      setItem(key: string, value: string) { if (throws) throw new Error('quota'); data.set(key, value) },
    }
  }

  it('restores only valid section keys', () => {
    const storage = fakeStorage({
      [PICKER_COLLAPSED_STORAGE_KEY]: JSON.stringify(['gs:g1', 'bogus', 42, 'gs:__ungrouped__']),
    })
    expect([...loadPickerCollapsed(storage)]).toEqual(['gs:g1', 'gs:__ungrouped__'])
  })

  it('tolerates invalid JSON and unavailable storage', () => {
    expect([...loadPickerCollapsed(fakeStorage({ [PICKER_COLLAPSED_STORAGE_KEY]: '{bad' }))]).toEqual([])
    expect([...loadPickerCollapsed(fakeStorage({}, true))]).toEqual([])
    expect(() => savePickerCollapsed(new Set(['gs:g1']), fakeStorage({}, true))).not.toThrow()
  })

  it('round-trips collapsed keys', () => {
    const storage = fakeStorage()
    savePickerCollapsed(new Set(['gs:g1', 'gs:g2']), storage)
    expect([...loadPickerCollapsed(storage)]).toEqual(['gs:g1', 'gs:g2'])
  })
})
