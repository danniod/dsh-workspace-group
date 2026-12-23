/** Right-side management panel: search, create, per-group actions, batch bar. */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import * as api from '../api'
import {
  clearSelection,
  closePanel,
  getState,
  pruneSelection,
  pushToast,
  refresh,
  selectMany,
  setDialog,
  setSearch,
  setShowArchived,
  toggleSelected,
  useUiState,
  withPending,
} from '../store'
import type { GroupSpaceView } from '../../contract'
import {
  basename,
  cx,
  describeBatchFailure,
  describeError,
  validateDisplayName,
} from '../util'
import { ChevronDownIcon, CloseIcon, FolderGroupIcon, PlusIcon, SearchIcon } from './icons'

function matchesQuery(group: GroupSpaceView, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  return group.name.toLowerCase().includes(needle) || group.path.toLowerCase().includes(needle)
}

interface GroupItemProps {
  group: GroupSpaceView
  selected: boolean
  expanded: boolean
  pending: boolean
  renaming: boolean
  renameValue: string
  renameError: string | null
  onToggleSelect: (checked: boolean) => void
  onToggleExpand: () => void
  onStartRename: () => void
  onRenameValue: (value: string) => void
  onCancelRename: () => void
  onSubmitRename: () => void
  onMove: () => void
  onToggleArchive: () => void
  onSetDefault: () => void
  onRemove: () => void
  onDelete: () => void
  onCreateWorkspace: () => void
}

function GroupItem(props: GroupItemProps) {
  const {
    group,
    selected,
    expanded,
    pending,
    renaming,
    renameValue,
    renameError,
    onToggleSelect,
    onToggleExpand,
    onStartRename,
    onRenameValue,
    onCancelRename,
    onSubmitRename,
    onMove,
    onToggleArchive,
    onSetDefault,
    onRemove,
    onDelete,
    onCreateWorkspace,
  } = props

  return (
    <div
      className={cx('wg-group', selected && 'wg-group--selected', group.archived && 'wg-group--archived')}
      role="listitem"
    >
      <div className="wg-group__main">
        <input
          className="wg-checkbox"
          type="checkbox"
          checked={selected}
          aria-label={'选择工作组空间 ' + group.name}
          onChange={(event) => onToggleSelect(event.target.checked)}
        />
        <div className="wg-group__body">
          <div className="wg-group__titleline">
            <span className="wg-group__name" title={group.name}>{group.name}</span>
            {group.isDefault && <span className="wg-badge wg-badge--default">默认</span>}
            {group.archived && <span className="wg-badge wg-badge--archived">已归档</span>}
          </div>
          <div className="wg-group__path" title={group.path}>{group.path}</div>
          <div className="wg-group__meta">
            <span>工作区 {String(group.workspaceCount)}</span>
            <span aria-hidden={true}>·</span>
            <span>会话 {String(group.sessionCount)}</span>
          </div>

          {renaming && (
            <div className="wg-rename">
              <input
                className={cx('wg-input', 'wg-rename__input', renameError !== null && 'wg-input--invalid')}
                type="text"
                value={renameValue}
                autoFocus
                maxLength={120}
                aria-label="新的显示名称"
                aria-invalid={renameError !== null}
                disabled={pending}
                onChange={(event) => onRenameValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    event.stopPropagation()
                    onSubmitRename()
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    onCancelRename()
                  }
                }}
              />
              <button type="button" className="wg-btn wg-btn--sm wg-btn--primary" disabled={pending} onClick={onSubmitRename}>
                保存
              </button>
              <button type="button" className="wg-btn wg-btn--sm wg-btn--outline" disabled={pending} onClick={onCancelRename}>
                取消
              </button>
              {renameError !== null && (
                <div className="wg-alert wg-alert--error wg-rename__error" role="alert">
                  {renameError}
                </div>
              )}
            </div>
          )}

          <div className="wg-group__actions">
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending || renaming}
              aria-label={'改名 ' + group.name}
              onClick={onStartRename}
            >
              改名
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending}
              aria-label={'移动目录 ' + group.name}
              onClick={onMove}
            >
              移动目录
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending}
              aria-label={(group.archived ? '取消归档 ' : '归档 ') + group.name}
              onClick={onToggleArchive}
            >
              {group.archived ? '取消归档' : '归档'}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending || group.isDefault}
              aria-label={'设为默认 ' + group.name}
              title="设为默认后，该组空间会作为快捷创建入口"
              onClick={onSetDefault}
            >
              {group.isDefault ? '当前默认' : '设为默认'}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending}
              aria-label={'移除 ' + group.name}
              onClick={onRemove}
            >
              移除
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--danger-ghost"
              disabled={pending}
              aria-label={'删除 ' + group.name}
              onClick={onDelete}
            >
              删除
            </button>
          </div>
        </div>
        <button
          type="button"
          className="wg-icon-btn wg-group__expand"
          aria-expanded={expanded}
          aria-label={(expanded ? '收起工作区列表 ' : '展开工作区列表 ') + group.name}
          onClick={onToggleExpand}
        >
          <ChevronDownIcon width={16} height={16} className={cx('wg-chevron', expanded && 'wg-chevron--open')} />
        </button>
      </div>

      {expanded && (
        <div className="wg-group__expanded">
          <div className="wg-group__expanded-head">
            <span className="wg-label">工作区（{String(group.workspaces.length)}）</span>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--outline"
              disabled={pending}
              aria-label={'在 ' + group.name + ' 中创建工作区'}
              onClick={onCreateWorkspace}
            >
              <PlusIcon width={14} height={14} />
              创建工作区
            </button>
          </div>
          {group.workspaces.length === 0 ? (
            <div className="wg-hint">该组空间下还没有工作区，点击「创建工作区」新建或加入一个目录。</div>
          ) : (
            <ul className="wg-ws-list">
              {group.workspaces.map((ws) => (
                <li key={ws.workspaceId !== '' ? ws.workspaceId : ws.path} className="wg-ws">
                  <div className="wg-ws__main">
                    <span className="wg-ws__title" title={ws.title}>{ws.title !== '' ? ws.title : basename(ws.path)}</span>
                    <span className="wg-ws__path" title={ws.path}>{ws.path}</span>
                  </div>
                  <span className="wg-badge wg-badge--count">会话 {String(ws.sessionIds.length)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

export function ManagerPanel() {
  const state = useUiState()
  const titleId = useId()
  const searchRef = useRef<HTMLInputElement | null>(null)
  const selectAllRef = useRef<HTMLInputElement | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)

  const pending = state.pending !== null
  const snapshot = state.snapshot
  const groups = useMemo<GroupSpaceView[]>(() => snapshot?.groups ?? [], [snapshot])

  const visibleGroups = useMemo(
    () => groups.filter((group) => (state.showArchived || !group.archived) && matchesQuery(group, state.search)),
    [groups, state.showArchived, state.search],
  )
  const visibleKey = visibleGroups.map((group) => group.id).join('|')

  const renamingRef = useRef<string | null>(null)
  renamingRef.current = renamingId

  useEffect(() => {
    searchRef.current?.focus()
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const current = getState()
      if (current.dialog.kind !== 'none') return
      if (renamingRef.current !== null) return
      event.preventDefault()
      closePanel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    pruneSelection(visibleGroups.map((group) => group.id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey])

  const selectedIds = visibleGroups.filter((group) => state.selected.has(group.id)).map((group) => group.id)
  const allSelected = visibleGroups.length > 0 && selectedIds.length === visibleGroups.length
  const someSelected = selectedIds.length > 0 && !allSelected

  useEffect(() => {
    if (selectAllRef.current !== null) selectAllRef.current.indeterminate = someSelected
  }, [someSelected])

  const defaultGroup = groups.find((group) => group.id === snapshot?.defaultGroupSpaceId) ?? groups.find((group) => group.isDefault)

  const cancelRename = (): void => {
    setRenamingId(null)
    setRenameValue('')
    setRenameError(null)
  }

  const submitRename = async (group: GroupSpaceView): Promise<void> => {
    if (pending) return
    const invalid = validateDisplayName(renameValue, '显示名称')
    if (invalid !== null) {
      setRenameError(invalid)
      return
    }
    const nextName = renameValue.trim()
    if (nextName === group.name) {
      cancelRename()
      return
    }
    setRenameError(null)
    try {
      const res = await withPending('rename:' + group.id, async () => {
        await api.updateGroup(group.id, { name: nextName })
        await refresh()
      })
      if (!res.ran) return
      pushToast('success', '已重命名为「' + nextName + '」')
      cancelRename()
    } catch (err) {
      setRenameError(describeError(err))
    }
  }

  const toggleArchive = async (group: GroupSpaceView): Promise<void> => {
    if (pending) return
    try {
      const res = await withPending('archive:' + group.id, async () => {
        await api.updateGroup(group.id, { archived: !group.archived })
        await refresh()
      })
      if (!res.ran) return
      pushToast('success', group.archived ? '已取消归档「' + group.name + '」' : '已归档「' + group.name + '」')
    } catch (err) {
      pushToast('error', describeError(err))
    }
  }

  const makeDefault = async (group: GroupSpaceView): Promise<void> => {
    if (pending || group.isDefault) return
    try {
      const res = await withPending('default:' + group.id, async () => {
        await api.updateGroup(group.id, { setDefault: true })
        await refresh()
      })
      if (!res.ran) return
      pushToast('success', '已将「' + group.name + '」设为默认组空间')
    } catch (err) {
      pushToast('error', describeError(err))
    }
  }

  const runBatch = async (op: 'archive' | 'unarchive'): Promise<void> => {
    if (pending || selectedIds.length === 0) return
    const ids = [...selectedIds]
    const label = op === 'archive' ? '归档' : '取消归档'
    try {
      const res = await withPending('batch:' + op, async () => {
        const result = await api.batch(op, ids)
        await refresh()
        return result
      })
      if (!res.ran) return
      const result = res.value
      selectMany(result.succeeded, false)
      if (result.failed.length > 0) {
        pushToast(
          'error',
          label + '完成 ' + String(result.succeeded.length) + ' 项，失败 ' + String(result.failed.length) + ' 项：' + describeBatchFailure(result.failed[0]),
        )
      } else {
        clearSelection()
        pushToast('success', label + '完成，共 ' + String(result.succeeded.length) + ' 项')
      }
    } catch (err) {
      pushToast('error', describeError(err))
    }
  }

  const toggleExpand = (id: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div
      className="wg-panel-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePanel()
      }}
    >
      <aside className="wg-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <header className="wg-panel__head">
          <div className="wg-panel__heading">
            <h2 id={titleId} className="wg-panel__title">工作组空间管理</h2>
            <p className="wg-panel__sub">
              统一管理工作组空间目录、工作区与关联会话
              {defaultGroup !== undefined ? ' · 默认：' + defaultGroup.name : ' · 尚未设置默认组空间'}
            </p>
          </div>
          <button type="button" className="wg-icon-btn" aria-label="关闭工作组空间管理面板" onClick={closePanel}>
            <CloseIcon width={18} height={18} />
          </button>
        </header>

        <div className="wg-toolbar">
          <div className="wg-search">
            <span className="wg-search__icon" aria-hidden={true}>
              <SearchIcon width={16} height={16} />
            </span>
            <input
              ref={searchRef}
              className="wg-input wg-search__input"
              type="search"
              value={state.search}
              placeholder="搜索显示名或路径…"
              aria-label="搜索工作组空间（显示名或路径）"
              onChange={(event) => setSearch(event.target.value)}
            />
            {state.search !== '' && (
              <button
                type="button"
                className="wg-icon-btn wg-search__clear"
                aria-label="清空搜索"
                onClick={() => setSearch('')}
              >
                <CloseIcon width={12} height={12} />
              </button>
            )}
          </div>
          <label className="wg-switch">
            <input
              type="checkbox"
              role="switch"
              checked={state.showArchived}
              onChange={(event) => setShowArchived(event.target.checked)}
            />
            <span>显示已归档</span>
          </label>
          <button
            type="button"
            className="wg-btn wg-btn--primary"
            aria-label="新建工作组空间"
            onClick={() => setDialog({ kind: 'create-group' })}
          >
            <PlusIcon width={16} height={16} />
            新建工作组空间
          </button>
        </div>

        {state.error !== null && (
          <div className="wg-panel__banner wg-alert wg-alert--error" role="alert">
            <span className="wg-alert__text">加载失败：{state.error}</span>
            <button type="button" className="wg-btn wg-btn--sm wg-btn--ghost" onClick={() => { void refresh() }}>
              重试
            </button>
          </div>
        )}

        <div className="wg-panel__scroll">
          {snapshot === null && state.loading && (
            <div className="wg-empty">
              <span className="wg-spinner" aria-hidden={true} />
              正在加载工作组空间…
            </div>
          )}

          {snapshot === null && !state.loading && state.error === null && (
            <div className="wg-empty">
              <div className="wg-empty__title">暂无数据</div>
              <div className="wg-empty__desc">点击「重试」加载工作组空间。</div>
              <button type="button" className="wg-btn wg-btn--primary" onClick={() => { void refresh() }}>
                重试
              </button>
            </div>
          )}

          {snapshot === null && !state.loading && state.error !== null && (
            <div className="wg-empty">
              <div className="wg-empty__title">无法加载工作组空间</div>
              <div className="wg-empty__desc">{state.error}</div>
              <button type="button" className="wg-btn wg-btn--primary" onClick={() => { void refresh() }}>
                重新加载
              </button>
            </div>
          )}

          {snapshot !== null && visibleGroups.length === 0 && (
            <div className="wg-empty">
              <FolderGroupIcon width={30} height={30} />
              {groups.length === 0 ? (
                <>
                  <div className="wg-empty__title">还没有工作组空间</div>
                  <div className="wg-empty__desc">点击「新建工作组空间」，选择一个已存在的目录即可开始分组管理。</div>
                  <button type="button" className="wg-btn wg-btn--primary" onClick={() => setDialog({ kind: 'create-group' })}>
                    新建工作组空间
                  </button>
                </>
              ) : state.search.trim() !== '' ? (
                <>
                  <div className="wg-empty__title">没有匹配的工作组空间</div>
                  <div className="wg-empty__desc">
                    尝试调整搜索关键词{!state.showArchived ? '，或打开「显示已归档」查看已归档项' : ''}。
                  </div>
                  <button type="button" className="wg-btn wg-btn--outline" onClick={() => setSearch('')}>
                    清空搜索
                  </button>
                </>
              ) : (
                <>
                  <div className="wg-empty__title">暂无未归档的工作组空间</div>
                  <div className="wg-empty__desc">当前列表只显示未归档项，打开「显示已归档」可查看全部。</div>
                  <button type="button" className="wg-btn wg-btn--outline" onClick={() => setShowArchived(true)}>
                    显示已归档
                  </button>
                </>
              )}
            </div>
          )}

          {snapshot !== null && visibleGroups.length > 0 && (
            <>
              <div className="wg-list-head">
                <label className="wg-checkbox-label">
                  <input
                    ref={selectAllRef}
                    className="wg-checkbox"
                    type="checkbox"
                    checked={allSelected}
                    aria-label="全选当前可见的工作组空间"
                    onChange={(event) => selectMany(visibleGroups.map((group) => group.id), event.target.checked)}
                  />
                  <span>全选</span>
                </label>
                <span className="wg-list-head__count">
                  显示 {String(visibleGroups.length)} / {String(groups.length)} 个
                  {state.loading && <span className="wg-spinner wg-spinner--muted" aria-hidden={true} />}
                </span>
              </div>
              <div className="wg-list" role="list" aria-label="工作组空间列表">
                {visibleGroups.map((group) => (
                  <GroupItem
                    key={group.id}
                    group={group}
                    selected={state.selected.has(group.id)}
                    expanded={expanded.has(group.id)}
                    pending={pending}
                    renaming={renamingId === group.id}
                    renameValue={renameValue}
                    renameError={renamingId === group.id ? renameError : null}
                    onToggleSelect={(checked) => toggleSelected(group.id, checked)}
                    onToggleExpand={() => toggleExpand(group.id)}
                    onStartRename={() => {
                      setRenamingId(group.id)
                      setRenameValue(group.name)
                      setRenameError(null)
                    }}
                    onRenameValue={(value) => {
                      setRenameValue(value)
                      setRenameError(null)
                    }}
                    onCancelRename={cancelRename}
                    onSubmitRename={() => { void submitRename(group) }}
                    onMove={() => setDialog({ kind: 'move-group', groupId: group.id })}
                    onToggleArchive={() => { void toggleArchive(group) }}
                    onSetDefault={() => { void makeDefault(group) }}
                    onRemove={() => setDialog({ kind: 'remove', ids: [group.id] })}
                    onDelete={() => setDialog({ kind: 'delete', ids: [group.id] })}
                    onCreateWorkspace={() => setDialog({ kind: 'create-workspace', groupId: group.id })}
                  />
                ))}
              </div>
            </>
          )}
        </div>

        {selectedIds.length > 0 && (
          <div className="wg-batch" role="region" aria-label="批处理操作">
            <span className="wg-batch__count">已选 {String(selectedIds.length)} 项</span>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--outline"
              disabled={pending}
              onClick={() => { void runBatch('archive') }}
            >
              归档
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--outline"
              disabled={pending}
              onClick={() => { void runBatch('unarchive') }}
            >
              取消归档
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--outline"
              disabled={pending}
              onClick={() => setDialog({ kind: 'remove', ids: [...selectedIds] })}
            >
              移除
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--danger-ghost"
              disabled={pending}
              onClick={() => setDialog({ kind: 'delete', ids: [...selectedIds] })}
            >
              删除
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending}
              aria-label="清除已选"
              onClick={clearSelection}
            >
              清除选择
            </button>
          </div>
        )}
      </aside>
    </div>
  )
}
