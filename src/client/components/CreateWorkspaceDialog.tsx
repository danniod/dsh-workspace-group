/** Workspace creation form hook/fields + the modal used from the manager panel. */
import { useId, useState, type KeyboardEvent } from 'react'
import * as api from '../api'
import { pushToast, refresh, useUiState, withPending } from '../store'
import type { GroupSpaceView } from '../../contract'
import { describeError, joinPath, validateDirName } from '../util'
import { useT } from '../i18n'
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
 * break the link and can be re-linked with restoreSync().
 */
export function useWorkspaceForm(): WorkspaceFormState {
  const t = useT()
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
    if (title.length > 120) return t('validate.displayNameTooLong')
    if (/[\u0000-\u001f\u007f]/.test(title)) return t('validate.displayNameControl')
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
  const t = useT()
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
        <span className="wg-label">{t('workspace.targetGroupDir')}</span>
        <div className="wg-readonly-path" title={group.path}>{group.path}</div>
      </div>

      <div className="wg-field">
        <label className="wg-label" htmlFor={dirId}>
          {t('common.dirName')} <span className="wg-req" aria-hidden={true}>*</span>
        </label>
        <input
          id={dirId}
          className="wg-input"
          type="text"
          value={form.dirName}
          placeholder={t('workspace.dirPlaceholderExample')}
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
          <span className="wg-hint">{t('workspace.dirHint')}</span>
        )}
      </div>

      <div className="wg-field">
        <div className="wg-label-row">
          <label className="wg-label" htmlFor={displayId}>{t('common.displayName')}</label>
          <div className="wg-sync-row">
            {form.overridden ? (
              <>
                <span className="wg-sync-row__state">{t('workspace.overridden')}</span>
                <button
                  type="button"
                  className="wg-btn wg-btn--sm wg-btn--ghost"
                  disabled={disabled}
                  onClick={form.restoreSync}
                >
                  {t('workspace.restoreSync')}
                </button>
              </>
            ) : (
              <span className="wg-sync-row__state">{t('workspace.synced')}</span>
            )}
          </div>
        </div>
        <input
          id={displayId}
          className="wg-input"
          type="text"
          value={form.displayName}
          placeholder={form.dirName.trim() !== '' ? form.dirName.trim() : t('workspace.defaultDisplayName')}
          maxLength={120}
          autoComplete="off"
          disabled={disabled}
          onChange={(event) => form.setDisplayName(event.target.value)}
          onKeyDown={handleKeyDown}
        />
      </div>

      <div className="wg-field">
        <span className="wg-label">{t('workspace.targetDir')}</span>
        <div className="wg-readonly-path" title={preview !== '' ? preview : undefined}>
          {preview !== '' ? preview : group.path + '/' + t('workspace.dirPlaceholder')}
        </div>
        <span className="wg-hint">{t('workspace.existsHint')}</span>
      </div>
    </>
  )
}

export interface CreateWorkspaceDialogProps {
  group: GroupSpaceView
  onClose: () => void
}

export function CreateWorkspaceDialog({ group, onClose }: CreateWorkspaceDialogProps) {
  const t = useT()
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
      pushToast('success', t('workspace.toast', { name: title }))
      onClose()
    } catch (err) {
      form.setError(describeError(err))
    }
  }

  return (
    <ModalFrame
      titleId={titleId}
      title={t('workspace.title', { name: group.name })}
      subtitle={t('workspace.subtitle')}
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
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="wg-btn wg-btn--primary"
            disabled={busy || liveDirInvalid}
            onClick={() => { void handleSubmit() }}
          >
            {busy && <span className="wg-spinner" aria-hidden={true} />}
            {busy ? t('workspace.creating') : t('workspace.create')}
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
