import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseWorkspaceJson, resolveImportCandidates } from '../../src/workspace-json-import.js'
import type { GroupSpaceRecord, WorkspaceSummary } from '../../src/contract.js'

function ws(id: string, workspacePath: string, sessions: string[] = [], title?: string): WorkspaceSummary {
  return { workspaceId: id, path: workspacePath, title: title ?? path.basename(workspacePath), sessionIds: sessions }
}

function record(id: string, groupPath: string, name = path.basename(groupPath)): GroupSpaceRecord {
  return { id, name, path: groupPath, archived: false, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
}

const resolveDirectory = (p: string): Promise<string> => Promise.resolve(p)

describe('parseWorkspaceJson', () => {
  it('reads DSH storage-domain workspace.json and keeps table keys as workspace ids', () => {
    const text = JSON.stringify({
      unit: { name: 'workspace', version: 2 },
      global: { initialized: true, defaultWorkspaceId: 'ws-1', workspaceIds: ['ws-1', 'ws-2'] },
      tables: {
        workspaces: {
          'ws-1': { path: '/projects/alpha/one', title: 'One', sessionIds: ['s-1', 's-2'] },
          'ws-2': { path: '/projects/beta/two', title: 'Two', sessionIds: [] },
          'ws-3': { path: 'relative/not-absolute', title: 'Invalid', sessionIds: [] },
        },
      },
    })
    const parsed = parseWorkspaceJson(text)
    expect(parsed.defaultWorkspaceId).toBe('ws-1')
    expect(parsed.workspaces).toEqual([
      ws('ws-1', '/projects/alpha/one', ['s-1', 's-2'], 'One'),
      ws('ws-2', '/projects/beta/two', [], 'Two'),
    ])
  })

  it('rejects malformed JSON or structure', () => {
    expect(() => parseWorkspaceJson('{bad')).toThrow(/不是合法 JSON/)
    expect(() => parseWorkspaceJson('{}')).toThrow(/缺少 tables.workspaces/)
    expect(() => parseWorkspaceJson('[]')).toThrow(/缺少 tables.workspaces/)
  })
})

describe('resolveImportCandidates', () => {
  it('clusters workspaces by parent directory and marks the default candidate', async () => {
    const result = await resolveImportCandidates({
      workspaces: [
        ws('ws-1', '/projects/alpha/one', ['s-1']),
        ws('ws-2', '/projects/alpha/two', ['s-2', 's-3']),
        ws('ws-3', '/projects/beta/three'),
      ],
      defaultWorkspaceId: 'ws-3',
      existingGroups: [],
      resolveDirectory,
    })
    expect(result.skipped).toEqual([])
    expect(result.candidates).toHaveLength(2)
    const alpha = result.candidates.find(c => c.path === '/projects/alpha')
    const beta = result.candidates.find(c => c.path === '/projects/beta')
    expect(alpha).toMatchObject({ name: 'alpha', workspaceCount: 2, sessionCount: 3, isDefaultCandidate: false })
    expect(beta).toMatchObject({ name: 'beta', workspaceCount: 1, sessionCount: 0, isDefaultCandidate: true })
    expect(result.candidates[0]?.path).toBe('/projects/alpha')
  })

  it('skips candidates conflicting with existing groups in either direction', async () => {
    const result = await resolveImportCandidates({
      workspaces: [
        ws('ws-1', '/projects/alpha/one'),
        ws('ws-2', '/projects/alpha/nested/two'),
        ws('ws-3', '/projects/beta/three'),
      ],
      existingGroups: [record('g-1', '/projects/alpha', 'Alpha')],
      resolveDirectory,
    })
    expect(result.candidates.map(c => c.path)).toEqual(['/projects/beta'])
    expect(result.skipped).toEqual([
      { path: '/projects/alpha', reason: '与已有组空间「Alpha」路径冲突', reasonCode: 'conflict', reasonName: 'Alpha', workspaceCount: 1 },
      { path: '/projects/alpha/nested', reason: '与已有组空间「Alpha」路径冲突', reasonCode: 'conflict', reasonName: 'Alpha', workspaceCount: 1 },
    ])
  })

  it('keeps ancestor candidates and drops nested candidates to avoid losing workspace grouping', async () => {
    const result = await resolveImportCandidates({
      workspaces: [
        ws('ws-1', '/projects/root/one'),
        ws('ws-2', '/projects/root/sub/two'),
      ],
      existingGroups: [],
      resolveDirectory,
    })
    expect(result.candidates.map(c => c.path)).toEqual(['/projects/root'])
    expect(result.candidates[0]?.workspaceCount).toBe(1)
    expect(result.skipped).toEqual([
      { path: '/projects/root/sub', reason: '已包含在候选组空间「root」中', reasonCode: 'covered', reasonName: 'root', workspaceCount: 1 },
    ])
  })
})
