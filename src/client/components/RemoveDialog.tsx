/** Remove dialog: unlink group space, choosing what happens to linked sessions. */
import { useId, useRef, useState } from 'react'
import * as api from '../api'
import { pushToast, refresh, selectMany, useUiState, withPending } from '../store'
import type { GroupSpaceView, RemoveMode } from '../../contract'
import { cx, describeBatchFailure, describeError } from '../util'
import { ModalFrame } from './Modal'

export interface RemoveDialogProps {
  ids: string[]
  onClose: () => void
}

export function RemoveDialog({ ids, onClose }: RemoveDialogProps) {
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
          pushToast('success', '已移除工作组空间「' + group.name + '」，已归档 ' + String(deleted) + ' 个会话')
        } else {
          pushToast('success', '已移除工作组空间「' + group.name + '」，' + String(kept) + ' 个会话保留为未分组')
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
          '移除完成 ' + String(result.succeeded.length) + ' 项，失败 ' + String(result.failed.length) + ' 项：' + describeBatchFailure(result.failed[0]),
        )
      } else {
        pushToast(
          'success',
          '已移除 ' + String(result.succeeded.length) + ' 个工作组空间' +
            (mode === 'delete-sessions' ? '，关联会话已归档' : '，关联会话保留为未分组'),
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
          ? '移除工作组空间「' + targets[0].name + '」？'
          : mode === 'delete-sessions'
            ? '移除 ' + String(targets.length) + ' 个工作组空间并删除会话？'
            : '移除 ' + String(targets.length) + ' 个工作组空间？'
      }
      subtitle="移除只解除组空间管理关系，不会删除磁盘上的目录与文件"
      size="md"
      initialFocusRef={cancelRef}
      onClose={busy ? undefined : onClose}
      showClose={!busy}
    >
      <p className="wg-confirm__lead">
        {single
          ? '请选择如何处理该组空间下的关联会话（共 ' + String(totalSessions) + ' 个）：'
          : '请选择如何处理以下 ' + String(targets.length) + ' 个组空间下的关联会话（共 ' + String(totalSessions) + ' 个）：'}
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
        <legend className="wg-label">关联会话处理方式</legend>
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
            <span className="wg-radio-card__title">删除会话（归档并移出列表）</span>
            <span className="wg-radio-card__desc">
              解除组空间关系并归档这些会话（共 {String(totalSessions)} 个），使其从会话列表移出；磁盘上的目录与文件保留。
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
            <span className="wg-radio-card__title">保留到「未分组」</span>
            <span className="wg-radio-card__desc">
              解除组空间关系，会话保留在「未分组」列表中可继续使用；磁盘上的目录与文件保留。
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
          取消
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
          {busy ? '正在移除…' : '确认移除'}
        </button>
      </div>
    </ModalFrame>
  )
}
