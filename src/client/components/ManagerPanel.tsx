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
import { useT } from '../i18n'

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
  const t = useT()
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
          aria-label={t('panel.selectGroupAria', { name: group.name })}
          onChange={(event) => onToggleSelect(event.target.checked)}
        />
        <div className="wg-group__body">
          <div className="wg-group__titleline">
            <span className="wg-group__name" title={group.name}>{group.name}</span>
            {group.isDefault && <span className="wg-badge wg-badge--default">{t('panel.badgeDefault')}</span>}
            {group.archived && <span className="wg-badge wg-badge--archived">{t('panel.badgeArchived')}</span>}
          </div>
          <div className="wg-group__path" title={group.path}>{group.path}</div>
          <div className="wg-group__meta">
            <span>{t('common.workspaces', { count: group.workspaceCount })}</span>
            <span aria-hidden={true}>·</span>
            <span>{t('common.sessions', { count: group.sessionCount })}</span>
          </div>

          {renaming && (
            <div className="wg-rename">
              <input
                className={cx('wg-input', 'wg-rename__input', renameError !== null && 'wg-input--invalid')}
                type="text"
                value={renameValue}
                autoFocus
                maxLength={120}
                aria-label={t('panel.newRenameAria')}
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
                {t('common.save')}
              </button>
              <button type="button" className="wg-btn wg-btn--sm wg-btn--outline" disabled={pending} onClick={onCancelRename}>
                {t('common.cancel')}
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
              aria-label={t('panel.renameAria', { name: group.name })}
              onClick={onStartRename}
            >
              {t('common.rename')}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending}
              aria-label={t('panel.moveAria', { name: group.name })}
              onClick={onMove}
            >
              {t('common.moveDirectory')}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending}
              aria-label={t(group.archived ? 'panel.unarchiveAria' : 'panel.archiveAria', { name: group.name })}
              onClick={onToggleArchive}
            >
              {group.archived ? t('common.unarchive') : t('common.archive')}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending || group.isDefault}
              aria-label={t('panel.setDefaultAria', { name: group.name })}
              title={t('panel.setDefaultTitle')}
              onClick={onSetDefault}
            >
              {group.isDefault ? t('common.currentDefault') : t('common.setDefault')}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending}
              aria-label={t('panel.removeAria', { name: group.name })}
              onClick={onRemove}
            >
              {t('common.remove')}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--danger-ghost"
              disabled={pending}
              aria-label={t('panel.deleteAria', { name: group.name })}
              onClick={onDelete}
            >
              {t('common.delete')}
            </button>
          </div>
        </div>
        <button
          type="button"
          className="wg-icon-btn wg-group__expand"
          aria-expanded={expanded}
          aria-label={t(expanded ? 'panel.collapseAria' : 'panel.expandAria', { name: group.name })}
          onClick={onToggleExpand}
        >
          <ChevronDownIcon width={16} height={16} className={cx('wg-chevron', expanded && 'wg-chevron--open')} />
        </button>
      </div>

      {expanded && (
        <div className="wg-group__expanded">
          <div className="wg-group__expanded-head">
            <span className="wg-label">{t('common.workspaceCount', { count: group.workspaces.length })}</span>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--outline"
              disabled={pending}
              aria-label={t('panel.createInGroupAria', { name: group.name })}
              onClick={onCreateWorkspace}
            >
              <PlusIcon width={14} height={14} />
              {t('common.createWorkspace')}
            </button>
          </div>
          {group.workspaces.length === 0 ? (
            <div className="wg-hint">{t('panel.noWorkspacesHint')}</div>
          ) : (
            <ul className="wg-ws-list">
              {group.workspaces.map((ws) => (
                <li key={ws.workspaceId !== '' ? ws.workspaceId : ws.path} className="wg-ws">
                  <div className="wg-ws__main">
                    <span className="wg-ws__title" title={ws.title}>{ws.title !== '' ? ws.title : basename(ws.path)}</span>
                    <span className="wg-ws__path" title={ws.path}>{ws.path}</span>
                  </div>
                  <span className="wg-badge wg-badge--count">{t('common.sessions', { count: ws.sessionIds.length })}</span>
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
  const t = useT()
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
    const invalid = validateDisplayName(renameValue, t('common.displayName'))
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
      pushToast('success', t('panel.toastRenamed', { name: nextName }))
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
      pushToast('success', group.archived
        ? t('panel.toastUnarchived', { name: group.name })
        : t('panel.toastArchived', { name: group.name }))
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
      pushToast('success', t('panel.toastDefault', { name: group.name }))
    } catch (err) {
      pushToast('error', describeError(err))
    }
  }

  const runBatch = async (op: 'archive' | 'unarchive'): Promise<void> => {
    if (pending || selectedIds.length === 0) return
    const ids = [...selectedIds]
    const label = op === 'archive' ? t('common.archive') : t('common.unarchive')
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
          t('panel.toastBatchPartial', {
            op: label,
            ok: result.succeeded.length,
            failed: result.failed.length,
            reason: describeBatchFailure(result.failed[0]),
          }),
        )
      } else {
        clearSelection()
        pushToast('success', t('panel.toastBatch', { op: label, count: result.succeeded.length }))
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
            <h2 id={titleId} className="wg-panel__title">{t('panel.title')}</h2>
            <p className="wg-panel__sub">
              {t('panel.subtitle') +
                (defaultGroup !== undefined ? t('panel.defaultSuffix', { name: defaultGroup.name }) : t('panel.noDefaultSuffix'))}
            </p>
          </div>
          <button type="button" className="wg-icon-btn" aria-label={t('panel.closeAria')} onClick={closePanel}>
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
              placeholder={t('panel.searchPlaceholder')}
              aria-label={t('panel.searchAria')}
              onChange={(event) => setSearch(event.target.value)}
            />
            {state.search !== '' && (
              <button
                type="button"
                className="wg-icon-btn wg-search__clear"
                aria-label={t('common.clearSearch')}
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
            <span>{t('common.showArchived')}</span>
          </label>
          <button
            type="button"
            className="wg-btn wg-btn--outline"
            aria-label={t('panel.importAria')}
            title={t('panel.importTitle')}
            onClick={() => setDialog({ kind: 'import', firstRun: false })}
          >
            <FolderGroupIcon width={16} height={16} />
            {t('common.importFromJson')}
          </button>
          <button
            type="button"
            className="wg-btn wg-btn--primary"
            aria-label={t('common.newGroup')}
            onClick={() => setDialog({ kind: 'create-group' })}
          >
            <PlusIcon width={16} height={16} />
            {t('common.newGroup')}
          </button>
        </div>

        {state.error !== null && (
          <div className="wg-panel__banner wg-alert wg-alert--error" role="alert">
            <span className="wg-alert__text">{t('panel.loadError', { error: state.error })}</span>
            <button type="button" className="wg-btn wg-btn--sm wg-btn--ghost" onClick={() => { void refresh() }}>
              {t('common.retry')}
            </button>
          </div>
        )}

        <div className="wg-panel__scroll">
          {snapshot === null && state.loading && (
            <div className="wg-empty">
              <span className="wg-spinner" aria-hidden={true} />
              {t('panel.loading')}
            </div>
          )}

          {snapshot === null && !state.loading && state.error === null && (
            <div className="wg-empty">
              <div className="wg-empty__title">{t('panel.noDataTitle')}</div>
              <div className="wg-empty__desc">{t('panel.noDataDesc')}</div>
              <button type="button" className="wg-btn wg-btn--primary" onClick={() => { void refresh() }}>
                {t('common.retry')}
              </button>
            </div>
          )}

          {snapshot === null && !state.loading && state.error !== null && (
            <div className="wg-empty">
              <div className="wg-empty__title">{t('panel.loadFailedTitle')}</div>
              <div className="wg-empty__desc">{state.error}</div>
              <button type="button" className="wg-btn wg-btn--primary" onClick={() => { void refresh() }}>
                {t('common.reload')}
              </button>
            </div>
          )}

          {snapshot !== null && visibleGroups.length === 0 && (
            <div className="wg-empty">
              <FolderGroupIcon width={30} height={30} />
              {groups.length === 0 ? (
                <>
                  <div className="wg-empty__title">{t('panel.emptyTitle')}</div>
                  <div className="wg-empty__desc">{t('panel.emptyDesc')}</div>
                  <button type="button" className="wg-btn wg-btn--outline" onClick={() => setDialog({ kind: 'import', firstRun: false })}>
                    {t('common.importFromJson')}
                  </button>
                  <button type="button" className="wg-btn wg-btn--primary" onClick={() => setDialog({ kind: 'create-group' })}>
                    {t('common.newGroup')}
                  </button>
                </>
              ) : state.search.trim() !== '' ? (
                <>
                  <div className="wg-empty__title">{t('panel.noMatchTitle')}</div>
                  <div className="wg-empty__desc">
                    {t('panel.noMatchDesc', { suffix: !state.showArchived ? t('panel.noMatchShowArchived') : '' })}
                  </div>
                  <button type="button" className="wg-btn wg-btn--outline" onClick={() => setSearch('')}>
                    {t('common.clearSearch')}
                  </button>
                </>
              ) : (
                <>
                  <div className="wg-empty__title">{t('panel.noActiveTitle')}</div>
                  <div className="wg-empty__desc">{t('panel.noActiveDesc')}</div>
                  <button type="button" className="wg-btn wg-btn--outline" onClick={() => setShowArchived(true)}>
                    {t('common.showArchived')}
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
                    aria-label={t('panel.selectAllAria')}
                    onChange={(event) => selectMany(visibleGroups.map((group) => group.id), event.target.checked)}
                  />
                  <span>{t('panel.selectAll')}</span>
                </label>
                <span className="wg-list-head__count">
                  {t('common.showingCount', { visible: visibleGroups.length, total: groups.length })}
                  {state.loading && <span className="wg-spinner wg-spinner--muted" aria-hidden={true} />}
                </span>
              </div>
              <div className="wg-list" role="list" aria-label={t('panel.listAria')}>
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
          <div className="wg-batch" role="region" aria-label={t('panel.batchAria')}>
            <span className="wg-batch__count">{t('common.selectedCount', { count: selectedIds.length })}</span>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--outline"
              disabled={pending}
              onClick={() => { void runBatch('archive') }}
            >
              {t('common.archive')}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--outline"
              disabled={pending}
              onClick={() => { void runBatch('unarchive') }}
            >
              {t('common.unarchive')}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--outline"
              disabled={pending}
              onClick={() => setDialog({ kind: 'remove', ids: [...selectedIds] })}
            >
              {t('common.remove')}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--danger-ghost"
              disabled={pending}
              onClick={() => setDialog({ kind: 'delete', ids: [...selectedIds] })}
            >
              {t('common.delete')}
            </button>
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending}
              aria-label={t('panel.clearSelection')}
              onClick={clearSelection}
            >
              {t('panel.clearSelection')}
            </button>
          </div>
        )}
      </aside>
    </div>
  )
}
