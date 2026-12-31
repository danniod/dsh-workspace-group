/**
 * Unified create flow that overrides DSH's built-in directory flow slot.
 *
 * The slot occupant (DirectoryFlow) is rendered inside the sidebar, whose CSS
 * containment would confine position:fixed descendants. It therefore only
 * publishes the owner props into a tiny external store; the actual modal is
 * rendered by OverlayHost inside the shell.overlay slot.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import * as api from '../api'
import { useT } from '../i18n'
import { getState, pushToast, refresh, useUiState, withPending } from '../store'
import type { GroupSpaceView } from '../../contract'
import { describeError, isRecoverableFormError, joinPath, validateDirName, validateDisplayName } from '../util'
import { CreateGroupForm } from './DirectoryBrowserModal'
import { useWorkspaceForm, WorkspaceFields } from './CreateWorkspaceDialog'
import { FolderGroupIcon } from './icons'
import { ModalFrame } from './Modal'

export interface DirectoryFlowProps {
  open: boolean
  busy: boolean
  onPicked: (path: string) => void
  onCancel: () => void
  onError: (message: string) => void
}

/* ------------------------------------------------------------------ */
/* Bridge: slot occupant -> overlay-rendered modal                     */
/* ------------------------------------------------------------------ */

let flowProps: DirectoryFlowProps | null = null
const flowListeners = new Set<() => void>()
// Multiple slots can mount DirectoryFlow at once (sidebar, hero, picker). Track each
// instance separately so a closed instance never overwrites or clears an open flow.
const flowInstances = new Map<object, DirectoryFlowProps>()
let activeFlowToken: object | null = null

function syncFlowProps(): void {
  let active: DirectoryFlowProps | null = null
  if (activeFlowToken !== null) {
    const current = flowInstances.get(activeFlowToken)
    if (current !== undefined && current.open) active = current
  }
  if (active === null) {
    activeFlowToken = null
    for (const [token, candidate] of flowInstances) {
      if (candidate.open) {
        active = candidate
        activeFlowToken = token
      }
    }
  }
  if (flowProps === active) return
  flowProps = active
  for (const listener of flowListeners) listener()
}

function subscribeFlowProps(listener: () => void): () => void {
  flowListeners.add(listener)
  return () => {
    flowListeners.delete(listener)
  }
}

function getFlowProps(): DirectoryFlowProps | null {
  return flowProps
}

/** Slot occupant for directory-flow slots (priority -10). Renders nothing itself. */
export function DirectoryFlow(props: DirectoryFlowProps) {
  const tokenRef = useRef<object | null>(null)
  if (tokenRef.current === null) tokenRef.current = {}
  const token = tokenRef.current

  useEffect(() => {
    flowInstances.set(token, props)
    if (props.open) activeFlowToken = token
    syncFlowProps()
  }, [props, token])

  useEffect(() => {
    return () => {
      flowInstances.delete(token)
      if (activeFlowToken === token) activeFlowToken = null
      syncFlowProps()
    }
  }, [token])

  return null
}

/** Rendered inside shell.overlay by OverlayHost. */
export function DirectoryFlowOverlay() {
  const current = useSyncExternalStore(subscribeFlowProps, getFlowProps, getFlowProps)
  if (current === null || !current.open) return null
  return <DirectoryFlowModal {...current} />
}

/* ------------------------------------------------------------------ */
/* Workspace step                                                      */
/* ------------------------------------------------------------------ */

interface FlowWorkspaceStepProps {
  groups: GroupSpaceView[]
  group: GroupSpaceView | null
  selectedId: string | null
  onSelect: (id: string) => void
  busy: boolean
  picked: boolean
  onPicked: (path: string) => void
  onError: (message: string) => void
  onSwitchToGroup: () => void
  onCancel: () => void
}

function FlowWorkspaceStep(props: FlowWorkspaceStepProps) {
  const t = useT()
  const { groups, group, selectedId, onSelect, busy, picked, onPicked, onError, onSwitchToGroup, onCancel } = props
  const state = useUiState()
  const selectId = useId()
  const form = useWorkspaceForm()
  const pending = state.pending !== null
  const disabled = busy || picked || pending
  const liveDirInvalid = form.dirName.trim() !== '' && validateDirName(form.dirName) !== null

  const handleSubmit = async (): Promise<void> => {
    if (disabled || group === null) return
    const invalid = form.validate()
    if (invalid !== null) {
      form.setError(invalid)
      return
    }
    form.setError(null)
    const dirName = form.dirName.trim()
    const displayName = form.effectiveDisplayName
    try {
      const res = await withPending('flow-create-workspace:' + group.id, () =>
        api.createWorkspace(group.id, dirName, displayName),
      )
      if (!res.ran) return
      const created = res.value
      const workspacePath =
        created.workspacePath ?? created.path ?? created.workspace?.path ?? joinPath(group.path, dirName)
      onPicked(workspacePath)
    } catch (err) {
      const message = describeError(err)
      form.setError(message)
      const inline =
        err instanceof api.ApiError &&
        (isRecoverableFormError(err) ||
          err.code === 'internal-error' ||
          err.code === 'network-error' ||
          err.code.startsWith('http-'))
      if (!inline) onError(message)
    }
  }

  if (groups.length === 0) {
    return (
      <div className="wg-empty">
        <FolderGroupIcon width={28} height={28} />
        <div className="wg-empty__title">{t('flow.emptyTitle')}</div>
        <div className="wg-empty__desc">{t('flow.emptyDesc')}</div>
        <div className="wg-modal__inline-actions">
          <button type="button" className="wg-btn wg-btn--outline" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button type="button" className="wg-btn wg-btn--primary" onClick={onSwitchToGroup}>
            {t('common.newGroup')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="wg-form-stack">
      <div className="wg-field">
        <label className="wg-label" htmlFor={selectId}>
          {t('flow.targetGroup')} <span className="wg-req" aria-hidden={true}>*</span>
        </label>
        <select
          id={selectId}
          className="wg-select"
          value={group !== null ? group.id : selectedId ?? ''}
          disabled={disabled}
          onChange={(event) => onSelect(event.target.value)}
        >
          {groups.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {item.isDefault ? t('common.default') : ''} — {item.path}
            </option>
          ))}
        </select>
        {group !== null && (
          <span className="wg-hint">
            {t('flow.groupStats', {
              workspaces: String(group.workspaceCount),
              sessions: String(group.sessionCount),
            })}
          </span>
        )}
      </div>

      {group !== null ? (
        <>
          <WorkspaceFields
            group={group}
            form={form}
            disabled={disabled}
            autoFocus={true}
            onSubmit={() => {
              void handleSubmit()
            }}
          />
          {form.error !== null && (
            <div className="wg-alert wg-alert--error" role="alert">
              {form.error}
            </div>
          )}
        </>
      ) : (
        <div className="wg-alert wg-alert--warn" role="status">
          {t('flow.selectGroup')}
        </div>
      )}

      <div className="wg-modal__inline-actions">
        <button
          type="button"
          className="wg-btn wg-btn--outline"
          disabled={pending}
          onClick={() => {
            if (!pending) onCancel()
          }}
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="wg-btn wg-btn--primary"
          disabled={disabled || group === null || liveDirInvalid}
          onClick={() => {
            void handleSubmit()
          }}
        >
          {(busy || picked) && <span className="wg-spinner" aria-hidden={true} />}
          {busy || picked ? t('flow.opening') : pending ? t('workspace.creating') : t('flow.createAndOpen')}
        </button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Flow modal                                                          */
/* ------------------------------------------------------------------ */

export function DirectoryFlowModal(props: DirectoryFlowProps) {
  const t = useT()
  const { open, busy, onPicked, onCancel, onError } = props
  const state = useUiState()
  const titleId = useId()
  const renameId = useId()
  const [mode, setMode] = useState<'workspace' | 'group'>('workspace')
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null)
  const [createdGroup, setCreatedGroup] = useState<GroupSpaceView | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [picked, setPicked] = useState(false)
  const wasOpen = useRef(false)

  const snapshot = state.snapshot
  const activeGroups = (snapshot?.groups ?? []).filter((group) => !group.archived)
  const selectedGroup = activeGroups.find((group) => group.id === selectedGroupId) ?? null
  const pending = state.pending !== null
  const locked = busy || picked || pending

  useEffect(() => {
    if (open && !wasOpen.current) {
      const snap = getState().snapshot
      const active = (snap?.groups ?? []).filter((group) => !group.archived)
      const preferredId = snap?.defaultGroupSpaceId
      const preferred =
        preferredId !== undefined && active.some((group) => group.id === preferredId)
          ? preferredId
          : active[0]?.id ?? null
      setMode('workspace')
      setSelectedGroupId(preferred)
      setCreatedGroup(null)
      setRenameValue('')
      setRenameError(null)
      setPicked(false)
      void refresh()
    }
    wasOpen.current = open
  }, [open])

  useEffect(() => {
    if (!open || createdGroup !== null) return
    const snap = state.snapshot
    const active = (snap?.groups ?? []).filter((group) => !group.archived)
    if (active.length === 0) return
    if (selectedGroupId === null || !active.some((group) => group.id === selectedGroupId)) {
      const preferredId = snap?.defaultGroupSpaceId
      const preferred =
        preferredId !== undefined && active.some((group) => group.id === preferredId)
          ? preferredId
          : active[0].id
      setSelectedGroupId(preferred)
    }
  }, [open, createdGroup, state.snapshot, selectedGroupId])

  const handleCancel = (): void => {
    if (locked) return
    onCancel()
  }

  const handlePicked = (path: string): void => {
    if (picked) return
    setPicked(true)
    void refresh()
    try {
      onPicked(path)
    } catch (err) {
      setPicked(false)
      onError(describeError(err))
    }
  }

  const handleGroupCreated = (group: GroupSpaceView): void => {
    setCreatedGroup(group)
    setRenameValue(group.name)
    setRenameError(null)
  }

  const handleSaveRename = async (): Promise<boolean> => {
    if (createdGroup === null) return false
    if (pending || picked) return false
    const invalid = validateDisplayName(renameValue, t('common.displayName'))
    if (invalid !== null) {
      setRenameError(invalid)
      return false
    }
    const nextName = renameValue.trim()
    if (nextName === createdGroup.name) return true
    try {
      const res = await withPending('flow-rename:' + createdGroup.id, async () => {
        await api.updateGroup(createdGroup.id, { name: nextName })
        await refresh()
        return nextName
      })
      if (!res.ran) return false
      const saved = res.value
      setCreatedGroup((prev) => (prev === null ? prev : { ...prev, name: saved }))
      setRenameValue(saved)
      setRenameError(null)
      pushToast('success', t('flow.renameToast', { name: saved }))
      return true
    } catch (err) {
      setRenameError(describeError(err))
      return false
    }
  }

  const handleContinueToWorkspace = async (): Promise<void> => {
    if (createdGroup === null || locked) return
    const saved = await handleSaveRename()
    if (!saved) return
    setSelectedGroupId(createdGroup.id)
    setCreatedGroup(null)
    setRenameError(null)
    setMode('workspace')
  }

  const handleDone = async (): Promise<void> => {
    if (createdGroup === null || locked) return
    const saved = await handleSaveRename()
    if (!saved) return
    onCancel()
  }

  const renameDirty = createdGroup !== null && renameValue.trim() !== createdGroup.name

  const heading =
    createdGroup !== null
      ? { title: t('flow.createdHeading'), subtitle: t('flow.createdSubtitle') }
      : mode === 'workspace'
        ? {
            title: t('flow.workspaceHeading'),
            subtitle: t('flow.workspaceSubtitle'),
          }
        : { title: t('flow.groupHeading'), subtitle: t('flow.groupSubtitle') }

  return (
    <ModalFrame
      titleId={titleId}
      title={heading.title}
      subtitle={heading.subtitle}
      size="lg"
      onClose={locked ? undefined : handleCancel}
      showClose={!locked}
    >
      <div className="wg-flow">
        {createdGroup !== null ? (
          <div className="wg-form-stack">
            <div className="wg-alert wg-alert--success" role="status">
              {t('flow.createdAlert', { name: createdGroup.name })}
            </div>
            <div className="wg-field">
              <span className="wg-label">{t('common.groupDirectory')}</span>
              <div className="wg-readonly-path" title={createdGroup.path}>{createdGroup.path}</div>
            </div>
            <div className="wg-field">
              <label className="wg-label" htmlFor={renameId}>{t('common.displayName')}</label>
              <input
                id={renameId}
                className="wg-input"
                type="text"
                value={renameValue}
                maxLength={120}
                autoComplete="off"
                disabled={locked}
                onChange={(event) => {
                  setRenameValue(event.target.value)
                  setRenameError(null)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void handleSaveRename()
                  }
                }}
              />
              <span className="wg-hint">{t('flow.renameHint')}</span>
            </div>
            {renameError !== null && (
              <div className="wg-alert wg-alert--error" role="alert">
                {renameError}
              </div>
            )}
            <div className="wg-modal__inline-actions">
              <button
                type="button"
                className="wg-btn wg-btn--outline"
                disabled={locked || !renameDirty}
                onClick={() => {
                  void handleSaveRename()
                }}
              >
                {pending ? t('flow.saving') : t('flow.saveName')}
              </button>
              <button
                type="button"
                className="wg-btn wg-btn--outline"
                disabled={locked}
                onClick={() => {
                  void handleDone()
                }}
              >
                {t('flow.done')}
              </button>
              <button
                type="button"
                className="wg-btn wg-btn--primary"
                disabled={locked}
                onClick={() => {
                  void handleContinueToWorkspace()
                }}
              >
                {pending && <span className="wg-spinner" aria-hidden={true} />}
                {t('flow.createInGroup')}
              </button>
            </div>
          </div>
        ) : mode === 'group' ? (
          <CreateGroupForm
            initialPath={snapshot?.lastPickerDirectory}
            onCreated={handleGroupCreated}
            onCancel={handleCancel}
            onFatalError={onError}
          />
        ) : snapshot === null && state.loading ? (
          <div className="wg-empty">
            <span className="wg-spinner" aria-hidden={true} />
            {t('flow.loading')}
          </div>
        ) : snapshot === null && state.error !== null ? (
          <div className="wg-form-stack">
            <div className="wg-alert wg-alert--error" role="alert">
              {t('flow.loadError', { error: state.error })}
            </div>
            <div className="wg-modal__inline-actions">
              <button type="button" className="wg-btn wg-btn--outline" onClick={handleCancel}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="wg-btn wg-btn--primary"
                onClick={() => {
                  void refresh()
                }}
              >
                {t('common.retry')}
              </button>
            </div>
          </div>
        ) : (
          <>
            {state.error !== null && (
              <div className="wg-alert wg-alert--error" role="alert">
                {t('flow.refreshError', { error: state.error })}
              </div>
            )}
            <FlowWorkspaceStep
              groups={activeGroups}
              group={selectedGroup}
              selectedId={selectedGroupId}
              onSelect={setSelectedGroupId}
              busy={busy}
              picked={picked}
              onPicked={handlePicked}
              onError={onError}
              onSwitchToGroup={() => setMode('group')}
              onCancel={handleCancel}
            />
          </>
        )}
      </div>
    </ModalFrame>
  )
}
