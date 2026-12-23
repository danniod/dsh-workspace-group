/** Workspace creation form hook/fields + the modal used from the manager panel. */
import { useId, useState, type KeyboardEvent } from 'react'
import * as api from '../api'
import { pushToast, refresh, useUiState, withPending } from '../store'
import type { GroupSpaceView } from '../../contract'
import { describeError, joinPath, validateDirName } from '../util'
import { ModalFrame } from './Modal'

export interface WorkspaceFormState {
  dirName: string
  displayName: string
  overridden: boolean
  error: string | null
  effectiveDisplayName: string
  setDirName: (value: string) => void
  setDisplayName: (value: string) => void
  restoreSync: () => void
  setError: (value: string | null) => void
  reset: () => void
  validate: () => string | null
}

/**
 * Display name follows the directory name until the user edits it; manual edits
 * break the link and can be re-linked with restoreSync() ("恢复同步").
 */
export function useWorkspaceForm(): WorkspaceFormState {
  const [dirName, setDirNameState] = useState('')
  const [displayName, setDisplayNameState] = useState('')
  const [overridden, setOverridden] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const setDirName = (value: string): void => {
    setDirNameState(value)
    if (!overridden) setDisplayNameState(value)
    setError(null)
  }

  const setDisplayName = (value: string): void => {
    setDisplayNameState(value)
    setOverridden(true)
    setError(null)
  }

  const restoreSync = (): void => {
    setOverridden(false)
    setDisplayNameState(dirName)
    setError(null)
  }

  const reset = (): void => {
    setDirNameState('')
    setDisplayNameState('')
    setOverridden(false)
    setError(null)
  }

  const validate = (): string | null => {
    const dirError = validateDirName(dirName)
    if (dirError !== null) return dirError
    const title = displayName.trim()
    if (title.length > 120) return '显示名称不能超过 120 个字符'
    if (/[\u0000-\u001f\u007f]/.test(title)) return '显示名称不能包含控制字符'
    return null
  }

  return {
    dirName,
    displayName,
    overridden,
    error,
    effectiveDisplayName: displayName.trim() !== '' ? displayName.trim() : dirName.trim(),
    setDirName,
    setDisplayName,
    restoreSync,
    setError,
    reset,
    validate,
  }
}

export interface WorkspaceFieldsProps {
  group: GroupSpaceView
  form: WorkspaceFormState
  disabled?: boolean
  autoFocus?: boolean
  onSubmit?: () => void
}

export function WorkspaceFields({ group, form, disabled = false, autoFocus = false, onSubmit }: WorkspaceFieldsProps) {
  const dirId = useId()
  const displayId = useId()
  const preview = form.dirName.trim() !== '' ? joinPath(group.path, form.dirName.trim()) : ''
  const liveDirError = form.dirName.trim() === '' ? null : validateDirName(form.dirName)

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!disabled && onSubmit !== undefined) onSubmit()
    }
  }

  return (
    <>
      <div className="wg-field">
        <span className="wg-label">目标组空间目录</span>
        <div className="wg-readonly-path" title={group.path}>{group.path}</div>
      </div>

      <div className="wg-field">
        <label className="wg-label" htmlFor={dirId}>
          目录名称 <span className="wg-req" aria-hidden={true}>*</span>
        </label>
        <input
          id={dirId}
          className="wg-input"
          type="text"
          value={form.dirName}
          placeholder="例如 my-project（单段目录名）"
          maxLength={120}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          disabled={disabled}
          aria-required={true}
          aria-invalid={liveDirError !== null}
          onChange={(event) => form.setDirName(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        {liveDirError !== null ? (
          <span className="wg-field-error" role="alert">{liveDirError}</span>
        ) : (
          <span className="wg-hint">目录名称只能是单段名称，不能包含 / 或 \，也不能是 . 或 ..</span>
        )}
      </div>

      <div className="wg-field">
        <div className="wg-label-row">
          <label className="wg-label" htmlFor={displayId}>显示名称</label>
          <div className="wg-sync-row">
            {form.overridden ? (
              <>
                <span className="wg-sync-row__state">已自定义（已解除同步）</span>
                <button
                  type="button"
                  className="wg-btn wg-btn--sm wg-btn--ghost"
                  disabled={disabled}
                  onClick={form.restoreSync}
                >
                  恢复同步
                </button>
              </>
            ) : (
              <span className="wg-sync-row__state">同步中 · 跟随目录名称</span>
            )}
          </div>
        </div>
        <input
          id={displayId}
          className="wg-input"
          type="text"
          value={form.displayName}
          placeholder={form.dirName.trim() !== '' ? form.dirName.trim() : '默认与目录名称相同'}
          maxLength={120}
          autoComplete="off"
          disabled={disabled}
          onChange={(event) => form.setDisplayName(event.target.value)}
          onKeyDown={handleKeyDown}
        />
      </div>

      <div className="wg-field">
        <span className="wg-label">将创建的工作区目录</span>
        <div className="wg-readonly-path" title={preview !== '' ? preview : undefined}>
          {preview !== '' ? preview : group.path + '/<目录名称>'}
        </div>
        <span className="wg-hint">若目录已存在，将直接复用并注册，不会覆盖已有文件。</span>
      </div>
    </>
  )
}

export interface CreateWorkspaceDialogProps {
  group: GroupSpaceView
  onClose: () => void
}

export function CreateWorkspaceDialog({ group, onClose }: CreateWorkspaceDialogProps) {
  const state = useUiState()
  const titleId = useId()
  const form = useWorkspaceForm()
  const busy = state.pending !== null
  const liveDirInvalid = form.dirName.trim() !== '' && validateDirName(form.dirName) !== null

  const handleSubmit = async (): Promise<void> => {
    if (busy) return
    const invalid = form.validate()
    if (invalid !== null) {
      form.setError(invalid)
      return
    }
    form.setError(null)
    const dirName = form.dirName.trim()
    const displayName = form.effectiveDisplayName
    try {
      const res = await withPending('create-workspace:' + group.id, async () => {
        const created = await api.createWorkspace(group.id, dirName, displayName)
        await refresh()
        return created
      })
      if (!res.ran) return
      const title = res.value.title ?? displayName
      pushToast('success', '工作区「' + title + '」已创建')
      onClose()
    } catch (err) {
      form.setError(describeError(err))
    }
  }

  return (
    <ModalFrame
      titleId={titleId}
      title={'在「' + group.name + '」中创建工作区'}
      subtitle="工作区目录将创建在组空间目录下，并自动加入该组空间"
      size="md"
      onClose={busy ? undefined : onClose}
      showClose={!busy}
      footer={
        <>
          <button
            type="button"
            className="wg-btn wg-btn--outline"
            disabled={busy}
            onClick={() => {
              if (!busy) onClose()
            }}
          >
            取消
          </button>
          <button
            type="button"
            className="wg-btn wg-btn--primary"
            disabled={busy || liveDirInvalid}
            onClick={() => { void handleSubmit() }}
          >
            {busy && <span className="wg-spinner" aria-hidden={true} />}
            {busy ? '正在创建…' : '创建工作区'}
          </button>
        </>
      }
    >
      <WorkspaceFields
        group={group}
        form={form}
        disabled={busy}
        autoFocus
        onSubmit={() => { void handleSubmit() }}
      />
      {form.error !== null && (
        <div className="wg-alert wg-alert--error" role="alert">
          {form.error}
        </div>
      )}
    </ModalFrame>
  )
}
