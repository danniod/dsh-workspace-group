import { describe, expect, it } from 'vitest'
import type { GroupSpaceView } from '../../src/contract'
import {
  assignRootGroupsToSections, groupSpaceIdFromSectionKey, groupSpaceSectionKey, isSameOrDescendant, owningWorkspaceParent, planGroupSpaceSections,
  resolveGroupSpaceId, UNGROUPED_SECTION_KEY,
} from '../../src/client/group-space-sections'

function group(id: string, path: string, workspaces: Array<{ workspaceId: string; path: string }> = []): GroupSpaceView {
  return {
    id,
    name: '组空间 ' + id,
    path,
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    isDefault: false,
    workspaces: workspaces.map(workspace => ({
      workspaceId: workspace.workspaceId,
      path: workspace.path,
      title: workspace.workspaceId,
      sessionIds: [],
    })),
    workspaceCount: workspaces.length,
    sessionCount: 0,
  }
}

describe('groupSpaceIdFromSectionKey', () => {
  it('decodes group ids from section keys and rejects derived buckets', () => {
    expect(groupSpaceIdFromSectionKey(groupSpaceSectionKey('team-a'))).toBe('team-a')
    expect(groupSpaceIdFromSectionKey(UNGROUPED_SECTION_KEY)).toBeUndefined()
    expect(groupSpaceIdFromSectionKey('workspace:abc')).toBeUndefined()
  })
})

describe('isSameOrDescendant', () => {
  it('matches the directory itself and descendants on segment boundaries', () => {
    expect(isSameOrDescendant('/a/g', '/a/g')).toBe(true)
    expect(isSameOrDescendant('/a/g', '/a/g/w')).toBe(true)
    expect(isSameOrDescendant('/a/g', '/a/g2/w')).toBe(false)
    expect(isSameOrDescendant('/a/g/', '/a/g/w/')).toBe(true)
    expect(isSameOrDescendant('/', '/anything')).toBe(true)
  })

  it('normalizes windows separators and drive paths', () => {
    expect(isSameOrDescendant('C:\\work\\group', 'C:\\work\\group\\ws')).toBe(true)
    expect(isSameOrDescendant('C:\\work\\group', 'C:\\work\\group2\\ws')).toBe(false)
  })

  it('compares windows paths case-insensitively like the host path module', () => {
    expect(isSameOrDescendant('C:\\Work\\Group', 'c:\\work\\group\\ws')).toBe(true)
    expect(isSameOrDescendant('\\\\SERVER\\Share\\Team', '\\\\server\\share\\team\\ws')).toBe(true)
    // POSIX paths stay case-sensitive.
    expect(isSameOrDescendant('/Work/Group', '/work/group/ws')).toBe(false)
  })
})

describe('resolveGroupSpaceId', () => {
  it('picks the longest containing group space', () => {
    const groups = [group('outer', '/work'), group('inner', '/work/team')]
    expect(resolveGroupSpaceId({ workspaceId: 'w', path: '/work/team/ws' }, groups)).toBe('inner')
    expect(resolveGroupSpaceId({ workspaceId: 'w', path: '/work/other/ws' }, groups)).toBe('outer')
    expect(resolveGroupSpaceId({ workspaceId: 'w', path: '/elsewhere/ws' }, groups)).toBeUndefined()
  })

  it('falls back to the host projection membership when paths disagree', () => {
    const groups = [group('a', '/x', [{ workspaceId: 'w1', path: '/legacy/w1' }])]
    expect(resolveGroupSpaceId({ workspaceId: 'w1', path: '/moved' }, groups)).toBe('a')
  })
})

describe('owningWorkspaceParent', () => {
  it('returns the nearest ancestor workspace strictly above the candidate', () => {
    const candidates = [
      { workspaceId: 'outer', path: '/g' },
      { workspaceId: 'mid', path: '/g/mid' },
      { workspaceId: 'leaf', path: '/g/mid/leaf' },
    ]
    expect(owningWorkspaceParent(candidates[2], candidates)).toBe('mid')
    expect(owningWorkspaceParent(candidates[1], candidates)).toBe('outer')
    expect(owningWorkspaceParent(candidates[0], candidates)).toBeUndefined()
  })

  it('does not treat sibling prefixes as ancestors', () => {
    const candidates = [
      { workspaceId: 'a', path: '/g/alpha' },
      { workspaceId: 'b', path: '/g/alphabet' },
    ]
    expect(owningWorkspaceParent(candidates[1], candidates)).toBeUndefined()
  })
})

describe('planGroupSpaceSections', () => {
  const groups = [
    group('a', '/work/a'),
    group('b', '/work/b'),
    group('empty', '/work/empty'),
  ]
  const workspaces = [
    { workspaceId: 'w-a1', path: '/work/a/app' },
    { workspaceId: 'w-b1', path: '/work/b/app' },
    { workspaceId: 'w-a2', path: '/work/a/app/sub' },
    { workspaceId: 'w-loose', path: '/other/loose' },
  ]

  it('groups workspaces by owning group space and appends the ungrouped bucket last', () => {
    const plans = planGroupSpaceSections(workspaces, groups, 'flat')
    expect(plans.map(plan => plan.key)).toEqual([
      groupSpaceSectionKey('a'), groupSpaceSectionKey('b'), groupSpaceSectionKey('empty'), UNGROUPED_SECTION_KEY,
    ])
    expect(plans[0].workspaceIds).toEqual(['w-a1', 'w-a2'])
    expect(plans[1].workspaceIds).toEqual(['w-b1'])
    expect(plans[2].workspaceIds).toEqual([])
    expect(plans[3]).toMatchObject({ label: '', workspaceIds: ['w-loose'] })
    expect(plans[0].parentOf).toEqual({})
  })

  it('keeps empty group spaces in host order', () => {
    const plans = planGroupSpaceSections(workspaces, groups, 'flat')
    expect(plans.map(plan => plan.key)).toEqual([
      groupSpaceSectionKey('a'), groupSpaceSectionKey('b'), groupSpaceSectionKey('empty'), UNGROUPED_SECTION_KEY,
    ])
    expect(plans[2].workspaceIds).toEqual([])
  })

  it('nests workspaces only within their own section in tree mode', () => {
    const plans = planGroupSpaceSections(workspaces, groups, 'tree')
    expect(plans[0].parentOf).toEqual({ 'w-a2': 'w-a1' })
    expect(plans[1].parentOf).toEqual({})
    expect(plans[3].parentOf).toEqual({})
  })

  it('does not nest a workspace under a workspace of another section', () => {
    // Explicit snapshot membership outranks the path prefix, so the nested
    // paths land in different sections and must stay unnested roots there.
    const nested = planGroupSpaceSections([
      { workspaceId: 'outer', path: '/shared/outer' },
      { workspaceId: 'inner', path: '/shared/outer/inner' },
    ], [
      group('a', '/gA', [{ workspaceId: 'outer', path: '/shared/outer' }]),
      group('b', '/gB', [{ workspaceId: 'inner', path: '/shared/outer/inner' }]),
    ], 'tree')
    expect(nested).toHaveLength(2)
    expect(nested[0].workspaceIds).toEqual(['outer'])
    expect(nested[0].parentOf).toEqual({})
    expect(nested[1].workspaceIds).toEqual(['inner'])
    expect(nested[1].parentOf).toEqual({})
  })

  it('omits the ungrouped bucket when every workspace belongs to a group space', () => {
    const plans = planGroupSpaceSections(workspaces.slice(0, 3), groups, 'flat')
    expect(plans.map(plan => plan.key)).not.toContain(UNGROUPED_SECTION_KEY)
  })

  it('returns one section per group space without an ungrouped bucket when there are no workspaces', () => {
    const plans = planGroupSpaceSections([], groups, 'tree')
    expect(plans.map(plan => plan.key)).toEqual([
      groupSpaceSectionKey('a'), groupSpaceSectionKey('b'), groupSpaceSectionKey('empty'),
    ])
    expect(plans.every(plan => plan.workspaceIds.length === 0)).toBe(true)
  })
})

describe('assignRootGroupsToSections', () => {
  const sections = [
    { key: 'gs:a', groupSpaceId: 'a', label: 'A', workspaceIds: ['w-a1', 'w-a2'], parentOf: { 'w-a2': 'w-a1' } },
    { key: 'gs:b', groupSpaceId: 'b', label: 'B', workspaceIds: ['w-b1'], parentOf: {} },
    { key: UNGROUPED_SECTION_KEY, label: '', workspaceIds: ['w-loose'], parentOf: {} },
  ]
  const root = (key: string) => ({ key })

  it('buckets root groups in section order and keeps the ungrouped bucket last', () => {
    const buckets = assignRootGroupsToSections([root('w-b1'), root('w-loose'), root('w-a1')], sections)
    expect(buckets.map(bucket => bucket.key)).toEqual(['gs:a', 'gs:b', UNGROUPED_SECTION_KEY])
    expect(buckets[0].groups.map(group => group.key)).toEqual(['w-a1'])
    expect(buckets[2]).toMatchObject({ label: '', groups: [{ key: 'w-loose' }] })
  })

  it('places a child re-homed as a root by the archived-only filter into its own section', () => {
    // Parent w-a1 is missing from root groups (its group was dropped), so the
    // tree builder re-homes w-a2 as a root; it must still land in section A.
    const buckets = assignRootGroupsToSections([root('w-a2'), root('w-b1')], sections)
    expect(buckets.map(bucket => bucket.key)).toEqual(['gs:a', 'gs:b'])
    expect(buckets[0].groups.map(group => group.key)).toEqual(['w-a2'])
  })

  it('puts stray ungrouped sessions (empty-key root group) into the ungrouped bucket', () => {
    const buckets = assignRootGroupsToSections([root(''), root('w-a1')], sections)
    expect(buckets.map(bucket => bucket.key)).toEqual(['gs:a', 'gs:b', UNGROUPED_SECTION_KEY])
    expect(buckets[2].groups.map(group => group.key)).toEqual([''])
  })

  it('creates an ungrouped bucket even when the plan has no ungrouped section', () => {
    const buckets = assignRootGroupsToSections([root('w-a1'), root('w-orphan')], sections.slice(0, 2))
    expect(buckets.map(bucket => bucket.key)).toEqual(['gs:a', 'gs:b', UNGROUPED_SECTION_KEY])
    expect(buckets[2]).toMatchObject({ label: '', groups: [{ key: 'w-orphan' }] })
  })

  it('never duplicates a root group when a workspace id appears in a section only once', () => {
    const buckets = assignRootGroupsToSections([root('w-a1'), root('w-a1')], sections)
    expect(buckets).toHaveLength(2)
    expect(buckets[0].groups).toHaveLength(2)
    expect(buckets[1].groups).toEqual([])
  })

  it('emits empty buckets for empty group spaces but never an empty ungrouped bucket', () => {
    const planWithEmptyGroup = [
      { key: 'gs:a', groupSpaceId: 'a', label: 'A', workspaceIds: ['w-a1'], parentOf: {} },
      { key: 'gs:empty', groupSpaceId: 'empty', label: 'Empty', workspaceIds: [], parentOf: {} },
      { key: UNGROUPED_SECTION_KEY, label: '', workspaceIds: [], parentOf: {} },
    ]
    const buckets = assignRootGroupsToSections([root('w-a1')], planWithEmptyGroup)
    expect(buckets).toEqual([
      { key: 'gs:a', label: 'A', groups: [root('w-a1')] },
      { key: 'gs:empty', label: 'Empty', groups: [] },
    ])
  })
})
