/** Generic confirmation dialog + the group-space delete confirmation built on it. */
import { useId, useRef, useState, type ReactNode } from 'react'
import * as api from '../api'
import { pushToast, refresh, selectMany, useUiState, withPending } from '../store'
import type { GroupSpaceView } from '../../contract'
import { describeBatchFailure, describeError } from '../util'
import { ModalFrame } from './Modal'
import { useT } from '../i18n'

export interface ConfirmDialogProps {
  title: string
  subtitle?: string
  children: ReactNode
  confirmLabel: string
  cancelLabel?: string
  busyLabel?: string
  tone?: 'danger' | 'primary'
  busy?: boolean
  confirmDisabled?: boolean
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  const t = useT()
  const {
    title,
    subtitle,
    children,
    confirmLabel,
    cancelLabel = t('confirm.defaultCancel'),
    busyLabel,
    tone = 'danger',
    busy = false,
    confirmDisabled = false,
    error,
    onConfirm,
    onCancel,
  } = props
  const titleId = useId()
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  return (
    <ModalFrame
      titleId={titleId}
      title={title}
      subtitle={subtitle}
      size="sm"
      role="alertdialog"
      initialFocusRef={cancelRef}
      onClose={busy ? undefined : onCancel}
      showClose={!busy}
    >
      <div className="wg-confirm__body">{children}</div>
      {error !== undefined && error !== null && (
        <div className="wg-alert wg-alert--error" role="alert">
          {error}
        </div>
      )}
      <div className="wg-modal__inline-actions">
        <button ref={cancelRef} type="button" className="wg-btn wg-btn--outline" disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={tone === 'danger' ? 'wg-btn wg-btn--danger' : 'wg-btn wg-btn--primary'}
          disabled={busy || confirmDisabled}
          onClick={onConfirm}
        >
          {busy && <span className="wg-spinner" aria-hidden={true} />}
          {busy ? (busyLabel ?? t('confirm.defaultBusy')) : confirmLabel}
        </button>
      </div>
    </ModalFrame>
  )
}

export interface DeleteGroupsDialogProps {
  ids: string[]
  onClose: () => void
}

/** Permanent deletion confirmation (removes registration + directory + sessions). */
export function DeleteGroupsDialog({ ids, onClose }: DeleteGroupsDialogProps) {
  const t = useT()
  const state = useUiState()
  const [error, setError] = useState<string | null>(null)
  const groups = state.snapshot?.groups ?? []
  const targets: GroupSpaceView[] = []
  for (const id of ids) {
    const group = groups.find((item) => item.id === id)
    if (group !== undefined) targets.push(group)
  }
  const busy = state.pending !== null
  const single = targets.length === 1 && ids.length === 1
  const totalSessions = targets.reduce((sum, group) => sum + group.sessionCount, 0)
  const totalWorkspaces = targets.reduce((sum, group) => sum + group.workspaceCount, 0)

  const handleConfirm = async (): Promise<void> => {
    if (busy || targets.length === 0) return
    setError(null)
    try {
      if (single) {
        const group = targets[0]
        const res = await withPending('delete-group', async () => {
          const result = await api.deleteGroup(group.id, true)
          await refresh()
          return result
        })
        if (!res.ran) return
        selectMany([group.id], false)
        const deleted = res.value?.deletedSessions ?? 0
        pushToast(
          'success',
          t('confirm.toastOne', {
            name: group.name,
            sessions: deleted > 0 ? t('confirm.toastOneSessions', { count: deleted }) : '',
          }),
        )
        onClose()
        return
      }
      const res = await withPending('delete-groups', async () => {
        const result = await api.batch('delete', ids, undefined, true)
        await refresh()
        return result
      })
      if (!res.ran) return
      const result = res.value
      selectMany(result.succeeded, false)
      if (result.failed.length > 0) {
        pushToast(
          'error',
          t('confirm.toastBatchPartial', {
            ok: result.succeeded.length,
            failed: result.failed.length,
            reason: describeBatchFailure(result.failed[0]),
          }),
        )
      } else {
        pushToast('success', t('confirm.toastBatch', { count: result.succeeded.length }))
      }
      onClose()
    } catch (err) {
      setError(describeError(err))
    }
  }

  return (
    <ConfirmDialog
      title={single ? t('confirm.deleteTitle') : t('confirm.deleteBatchTitle', { count: targets.length })}
      subtitle={t('confirm.deleteSubtitle')}
      confirmLabel={single ? t('confirm.deleteConfirm') : t('confirm.deleteBatchConfirm', { count: targets.length })}
      busyLabel={t('confirm.deleteBusy')}
      tone="danger"
      busy={busy}
      confirmDisabled={targets.length === 0}
      error={error}
      onConfirm={() => {
        void handleConfirm()
      }}
      onCancel={() => {
        if (!busy) onClose()
      }}
    >
      <p className="wg-confirm__lead">
        {t('confirm.deleteDesc')}
      </p>
      <div className="wg-path-list" role="list">
        {targets.map((group) => (
          <div key={group.id} className="wg-path-list__item" role="listitem">
            <span className="wg-path-list__name">{group.name}</span>
            <span className="wg-path-list__path" title={group.path}>{group.path}</span>
          </div>
        ))}
      </div>
      <p className="wg-hint">
        {t('confirm.deleteTotals', { workspaces: totalWorkspaces, sessions: totalSessions })}
      </p>
    </ConfirmDialog>
  )
}
