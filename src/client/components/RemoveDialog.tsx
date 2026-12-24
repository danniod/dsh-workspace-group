/** Remove dialog: unlink group space, choosing what happens to linked sessions. */
import { useId, useRef, useState } from 'react'
import * as api from '../api'
import { pushToast, refresh, selectMany, useUiState, withPending } from '../store'
import type { GroupSpaceView, RemoveMode } from '../../contract'
import { cx, describeBatchFailure, describeError } from '../util'
import { ModalFrame } from './Modal'
import { useT } from '../i18n'

export interface RemoveDialogProps {
  ids: string[]
  onClose: () => void
}

export function RemoveDialog({ ids, onClose }: RemoveDialogProps) {
  const t = useT()
  const state = useUiState()
  const titleId = useId()
  const radioName = useId()
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  const [mode, setMode] = useState<RemoveMode>('keep-ungrouped')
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

  const handleConfirm = async (): Promise<void> => {
    if (busy || targets.length === 0) return
    setError(null)
    try {
      if (single) {
        const group = targets[0]
        const res = await withPending('remove-group', async () => {
          const result = await api.removeGroup(group.id, mode)
          await refresh()
          return result
        })
        if (!res.ran) return
        selectMany([group.id], false)
        const deleted = res.value?.deletedSessions ?? 0
        const kept = res.value?.keptUngroupedSessions ?? 0
        if (mode === 'delete-sessions') {
          pushToast('success', t('remove.toastOne', { name: group.name, count: deleted }))
        } else {
          pushToast('success', t('remove.toastKeep', { name: group.name, count: kept }))
        }
        onClose()
        return
      }
      const res = await withPending('remove-groups', async () => {
        const result = await api.batch('remove', ids, mode)
        await refresh()
        return result
      })
      if (!res.ran) return
      const result = res.value
      selectMany(result.succeeded, false)
      if (result.failed.length > 0) {
        pushToast(
          'error',
          t('remove.toastBatchPartial', {
            ok: result.succeeded.length,
            failed: result.failed.length,
            reason: describeBatchFailure(result.failed[0]),
          }),
        )
      } else {
        pushToast(
          'success',
          t('remove.toastBatch', {
            count: result.succeeded.length,
            sessions: mode === 'delete-sessions' ? t('remove.toastBatchArchived') : t('remove.toastBatchUngrouped'),
          }),
        )
      }
      onClose()
    } catch (err) {
      setError(describeError(err))
    }
  }

  return (
    <ModalFrame
      titleId={titleId}
      title={
        single
          ? t('remove.singleTitle', { name: targets[0].name })
          : mode === 'delete-sessions'
            ? t('remove.batchDeleteTitle', { count: targets.length })
            : t('remove.batchTitle', { count: targets.length })
      }
      subtitle={t('remove.subtitle')}
      size="md"
      initialFocusRef={cancelRef}
      onClose={busy ? undefined : onClose}
      showClose={!busy}
    >
      <p className="wg-confirm__lead">
        {single
          ? t('remove.singleQuestion', { count: totalSessions })
          : t('remove.batchQuestion', { groups: targets.length, count: totalSessions })}
      </p>
      {!single && (
        <div className="wg-path-list" role="list">
          {targets.map((group) => (
            <div key={group.id} className="wg-path-list__item" role="listitem">
              <span className="wg-path-list__name">{group.name}</span>
              <span className="wg-path-list__path" title={group.path}>{group.path}</span>
            </div>
          ))}
        </div>
      )}
      <fieldset className="wg-radio-group" disabled={busy}>
        <legend className="wg-label">{t('remove.sessionLegend')}</legend>
        <label className={cx('wg-radio-card', mode === 'delete-sessions' && 'wg-radio-card--selected')}>
          <input
            type="radio"
            name={radioName}
            value="delete-sessions"
            checked={mode === 'delete-sessions'}
            onChange={() => setMode('delete-sessions')}
            disabled={busy}
          />
          <span className="wg-radio-card__text">
            <span className="wg-radio-card__title">{t('remove.deleteSessionsTitle')}</span>
            <span className="wg-radio-card__desc">
              {t('remove.deleteSessionsDesc', { count: totalSessions })}
            </span>
          </span>
        </label>
        <label className={cx('wg-radio-card', mode === 'keep-ungrouped' && 'wg-radio-card--selected')}>
          <input
            type="radio"
            name={radioName}
            value="keep-ungrouped"
            checked={mode === 'keep-ungrouped'}
            onChange={() => setMode('keep-ungrouped')}
            disabled={busy}
          />
          <span className="wg-radio-card__text">
            <span className="wg-radio-card__title">{t('remove.keepUngroupedTitle')}</span>
            <span className="wg-radio-card__desc">
              {t('remove.keepUngroupedDesc')}
            </span>
          </span>
        </label>
      </fieldset>
      {error !== null && (
        <div className="wg-alert wg-alert--error" role="alert">
          {error}
        </div>
      )}
      <div className="wg-modal__inline-actions">
        <button ref={cancelRef} type="button" className="wg-btn wg-btn--outline" disabled={busy} onClick={() => {
          if (!busy) onClose()
        }}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="wg-btn wg-btn--primary"
          disabled={busy || targets.length === 0}
          onClick={() => {
            void handleConfirm()
          }}
        >
          {busy && <span className="wg-spinner" aria-hidden={true} />}
          {busy ? t('remove.removing') : t('remove.confirm')}
        </button>
      </div>
    </ModalFrame>
  )
}
