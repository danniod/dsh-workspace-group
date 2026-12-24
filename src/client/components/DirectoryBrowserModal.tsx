/** Directory browser + create/move group-space dialogs, all funnelled through the Host picker API. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import * as api from '../api'
import { getState, pushToast, refresh, useUiState, withPending } from '../store'
import type { GroupSpaceView, PickerListing } from '../../contract'
import {
  basename,
  cx,
  describeError,
  formatBytes,
  joinPath,
  numberOrUndefined,
  parentPath,
  readCrossDiskDetails,
  validateDirName,
  type CrossDiskDetails,
} from '../util'
import { useT } from '../i18n'
import { ConfirmDialog } from './ConfirmDialog'
import { FolderIcon, PlusIcon } from './icons'
import { ModalFrame } from './Modal'

/* ------------------------------------------------------------------ */
/* DirectoryBrowser                                                    */
/* ------------------------------------------------------------------ */

export interface DirectoryBrowserSelectCurrent {
  label: string
  selected?: boolean
  disabled?: boolean
  onSelect: (path: string) => void
}

export interface DirectoryBrowserProps {
  initialPath?: string
  onPathChange?: (path: string) => void
  busy?: boolean
  onFatalError?: (message: string) => void
  selectCurrent?: DirectoryBrowserSelectCurrent
}

export function DirectoryBrowser(props: DirectoryBrowserProps) {
  const { initialPath, onPathChange, busy = false, onFatalError, selectCurrent } = props
  const t = useT()
  const state = useUiState()
  const pending = state.pending !== null
  const [inputPath, setInputPath] = useState(initialPath ?? '')
  const [listing, setListing] = useState<PickerListing | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mkdirOpen, setMkdirOpen] = useState(false)
  const [mkdirName, setMkdirName] = useState('')
  const [mkdirError, setMkdirError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const onPathChangeRef = useRef(onPathChange)
  onPathChangeRef.current = onPathChange
  const onFatalErrorRef = useRef(onFatalError)
  onFatalErrorRef.current = onFatalError
  const attemptRef = useRef<string | undefined>(initialPath)
  const loadSeq = useRef(0)

  const load = useCallback(async (target?: string): Promise<void> => {
    const seq = ++loadSeq.current
    attemptRef.current = target
    setLoading(true)
    setError(null)
    setNotice(null)
    try {
      const res = await api.pickerList(target)
      if (seq !== loadSeq.current) return
      setListing(res)
      setInputPath(res.path)
      setLoading(false)
      setMkdirOpen(false)
      setMkdirName('')
      setMkdirError(null)
      onPathChangeRef.current?.(res.path)
    } catch (err) {
      if (seq !== loadSeq.current) return
      setLoading(false)
      const message = describeError(err)
      setError(message)
      if (err instanceof api.ApiError && err.code === 'picker-not-available') {
        onFatalErrorRef.current?.(message)
      }
    }
  }, [])

  useEffect(() => {
    void load(initialPath)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submitPath = (): void => {
    if (loading) return
    const target = inputPath.trim()
    void load(target === '' ? undefined : target)
  }

  const goParent = (): void => {
    if (listing === null || listing.parent === null || loading) return
    void load(listing.parent)
  }

  const goHome = (): void => {
    if (listing === null || listing.home === '' || loading) return
    void load(listing.home)
  }

  const handleMkdir = async (): Promise<void> => {
    if (listing === null || pending) return
    const invalid = validateDirName(mkdirName)
    if (invalid !== null) {
      setMkdirError(invalid)
      return
    }
    setMkdirError(null)
    try {
      const res = await withPending('picker-mkdir', () => api.pickerMkdir(listing.path, mkdirName.trim()))
      if (!res.ran) return
      const createdPath = res.value.path !== '' ? res.value.path : joinPath(listing.path, mkdirName.trim())
      const createdName = basename(createdPath) || mkdirName.trim()
      await load(createdPath)
      setNotice(t('browser.createdNotice', { name: createdName }))
    } catch (err) {
      setMkdirError(describeError(err))
    }
  }

  const disabled = loading || busy || pending

  return (
    <div className="wg-browser">
      <div className="wg-browser__nav">
        <input
          className="wg-input wg-browser__path-input"
          type="text"
          value={inputPath}
          placeholder={t('browser.pathPlaceholder')}
          aria-label={t('browser.pathAria')}
          spellCheck={false}
          autoComplete="off"
          autoFocus
          onChange={(event) => setInputPath(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.stopPropagation()
              submitPath()
            }
          }}
        />
        <button type="button" className="wg-btn wg-btn--sm wg-btn--outline" disabled={disabled || listing?.parent === null || listing === null} onClick={goParent}>
          {t('browser.up')}
        </button>
        <button type="button" className="wg-btn wg-btn--sm wg-btn--outline" disabled={disabled || listing === null || listing.home === ''} onClick={goHome}>
          {t('browser.home')}
        </button>
        <button type="button" className="wg-btn wg-btn--sm wg-btn--outline" disabled={disabled} onClick={submitPath}>
          {t('browser.go')}
        </button>
      </div>

      {listing === null && loading && (
        <div className="wg-browser__state">
          <span className="wg-spinner" aria-hidden={true} />
          {t('browser.loading')}
        </div>
      )}

      {listing === null && !loading && (
        <div className="wg-browser__state">
          <div className="wg-alert wg-alert--error" role="alert">
            {error ?? t('browser.readError')}
          </div>
          <button
            type="button"
            className="wg-btn wg-btn--sm wg-btn--outline"
            onClick={() => {
              void load(attemptRef.current)
            }}
          >
            {t('common.retry')}
          </button>
        </div>
      )}

      {listing !== null && (
        <>
          <div className="wg-browser__crumbs">
            <span className="wg-browser__label">{t('browser.currentDir')}</span>
            <span className="wg-browser__current" title={listing.path}>{listing.path}</span>
            {loading && <span className="wg-spinner" aria-hidden={true} />}
          </div>

          {error !== null && (
            <div className="wg-alert wg-alert--error" role="alert">
              <span className="wg-alert__text">{error}</span>
              <button
                type="button"
                className="wg-btn wg-btn--sm wg-btn--ghost"
                onClick={() => {
                  void load(attemptRef.current)
                }}
              >
                {t('common.retry')}
              </button>
            </div>
          )}

          <div className="wg-browser__list" aria-label={t('browser.subdirsAria')}>
            {listing.entries.length === 0 ? (
              <div className="wg-browser__empty">{loading ? t('browser.reading') : t('browser.noSubdirs')}</div>
            ) : (
              listing.entries.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  className="wg-browser__entry"
                  disabled={disabled}
                  title={entry.path}
                  onClick={() => {
                    void load(entry.path)
                  }}
                >
                  <FolderIcon width={16} height={16} />
                  <span className="wg-browser__entry-name">{entry.name}</span>
                </button>
              ))
            )}
          </div>

          {listing.truncated && <div className="wg-hint">{t('browser.truncated')}</div>}

          <div className="wg-browser__actions">
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--outline"
              disabled={disabled}
              aria-expanded={mkdirOpen}
              onClick={() => {
                setMkdirOpen((open) => !open)
                setMkdirError(null)
              }}
            >
              <PlusIcon width={14} height={14} />
              {mkdirOpen ? t('browser.hideMkdir') : t('browser.newFolder')}
            </button>
            {selectCurrent !== undefined && (
              <button
                type="button"
                className={cx('wg-btn', 'wg-btn--sm', selectCurrent.selected === true ? 'wg-btn--primary' : 'wg-btn--outline')}
                aria-pressed={selectCurrent.selected === true}
                disabled={disabled || selectCurrent.disabled === true}
                onClick={() => selectCurrent.onSelect(listing.path)}
              >
                {selectCurrent.selected === true ? t('browser.selectedCurrent') : selectCurrent.label}
              </button>
            )}
          </div>

          {mkdirOpen && (
            <div className="wg-browser__mkdir">
              <input
                className="wg-input"
                type="text"
                value={mkdirName}
                placeholder={t('browser.newFolderName')}
                aria-label={t('browser.newFolderName')}
                maxLength={120}
                autoFocus
                disabled={pending}
                onChange={(event) => {
                  setMkdirName(event.target.value)
                  setMkdirError(null)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    event.stopPropagation()
                    void handleMkdir()
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    setMkdirOpen(false)
                    setMkdirName('')
                    setMkdirError(null)
                  }
                }}
              />
              <button type="button" className="wg-btn wg-btn--sm wg-btn--primary" disabled={pending} onClick={() => { void handleMkdir() }}>
                {pending ? t('common.creating') : t('common.create')}
              </button>
              <button
                type="button"
                className="wg-btn wg-btn--sm wg-btn--outline"
                disabled={pending}
                onClick={() => {
                  setMkdirOpen(false)
                  setMkdirName('')
                  setMkdirError(null)
                }}
              >
                {t('common.cancel')}
              </button>
            </div>
          )}
          {mkdirError !== null && (
            <div className="wg-alert wg-alert--error" role="alert">
              {mkdirError}
            </div>
          )}
          {notice !== null && (
            <div className="wg-alert wg-alert--success" role="status">
              {notice}
            </div>
          )}
        </>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* CreateGroupForm                                                     */
/* ------------------------------------------------------------------ */

export interface CreateGroupFormProps {
  initialPath?: string
  onCreated: (group: GroupSpaceView) => void
  onCancel: () => void
  showCancel?: boolean
  onFatalError?: (message: string) => void
}

export function CreateGroupForm(props: CreateGroupFormProps) {
  const { initialPath, onCreated, onCancel, showCancel = true, onFatalError } = props
  const t = useT()
  const state = useUiState()
  const pending = state.pending !== null
  const nameId = useId()
  const nameRef = useRef<HTMLInputElement | null>(null)
  const [currentPath, setCurrentPath] = useState<string | null>(null)
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [nameEdited, setNameEdited] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const defaultName = selectedPath !== null ? basename(selectedPath) : (currentPath !== null ? basename(currentPath) : '')
  const nameValue = nameEdited ? name : defaultName

  const handleSubmit = async (): Promise<void> => {
    if (pending) return
    if (selectedPath === null) {
      setError(t('browser.selectFirst'))
      return
    }
    const effectiveName = nameValue.trim()
    if (effectiveName.length > 120) {
      setError(t('validate.displayNameTooLong'))
      return
    }
    if (/[\u0000-\u001f\u007f]/.test(effectiveName)) {
      setError(t('validate.displayNameControl'))
      return
    }
    setError(null)
    try {
      const res = await withPending('create-group', async () => {
        const created = await api.createGroup(selectedPath, effectiveName === '' ? undefined : effectiveName)
        await refresh()
        const snap = getState().snapshot
        return snap?.groups.find((item) => item.id === created.id) ?? created
      })
      if (!res.ran) return
      pushToast('success', t('browser.toastCreated', { name: res.value.name }))
      onCreated(res.value)
    } catch (err) {
      setError(describeError(err))
    }
  }

  return (
    <div className="wg-form-stack">
      <div className="wg-field">
        <span className="wg-label">{t('browser.selectDirectory')}</span>
        <DirectoryBrowser
          initialPath={initialPath}
          onFatalError={onFatalError}
          onPathChange={(next) => {
            setCurrentPath(next)
            setSelectedPath(null)
            setError(null)
          }}
          selectCurrent={{
            label: t('common.selectCurrentDirectory'),
            selected: selectedPath !== null && selectedPath === currentPath,
            disabled: pending,
            onSelect: (picked) => {
              setSelectedPath(picked)
              setError(null)
              nameRef.current?.focus()
            },
          }}
        />
      </div>

      <div className="wg-field">
        <div className="wg-label-row">
          <label className="wg-label" htmlFor={nameId}>{t('common.displayName')}</label>
          {nameEdited && (
            <button
              type="button"
              className="wg-btn wg-btn--sm wg-btn--ghost"
              disabled={pending}
              onClick={() => {
                setNameEdited(false)
                setName('')
              }}
            >
              {t('browser.restoreDefault')}
            </button>
          )}
        </div>
        <input
          id={nameId}
          ref={nameRef}
          className="wg-input"
          type="text"
          value={nameValue}
          placeholder={selectedPath !== null ? (basename(selectedPath) || t('browser.defaultName')) : t('browser.useSelectedName')}
          maxLength={120}
          autoComplete="off"
          disabled={pending}
          onChange={(event) => {
            setNameEdited(true)
            setName(event.target.value)
            setError(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              void handleSubmit()
            }
          }}
        />
        <span className="wg-hint">{t('browser.nameHint')}</span>
      </div>

      <div className="wg-field">
        <span className="wg-label">{t('browser.groupPath')}</span>
        <div className="wg-readonly-path" title={selectedPath ?? undefined}>
          {selectedPath ?? t('browser.noPathSelected')}
        </div>
      </div>

      {error !== null && (
        <div className="wg-alert wg-alert--error" role="alert">
          {error}
        </div>
      )}

      <div className="wg-modal__inline-actions">
        {showCancel && (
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
        )}
        <button
          type="button"
          className="wg-btn wg-btn--primary"
          disabled={pending || selectedPath === null}
          onClick={() => { void handleSubmit() }}
        >
          {pending && <span className="wg-spinner" aria-hidden={true} />}
          {pending ? t('common.creating') : t('browser.createGroup')}
        </button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* CreateGroupModal (manager panel)                                    */
/* ------------------------------------------------------------------ */

export interface CreateGroupModalProps {
  onClose: () => void
}

export function CreateGroupModal({ onClose }: CreateGroupModalProps) {
  const t = useT()
  const state = useUiState()
  const titleId = useId()
  const busy = state.pending !== null
  return (
    <ModalFrame
      titleId={titleId}
      title={t('browser.createTitle')}
      subtitle={t('browser.createSubtitle')}
      size="lg"
      onClose={busy ? undefined : onClose}
      showClose={!busy}
    >
      <CreateGroupForm
        initialPath={state.snapshot?.lastPickerDirectory}
        onCreated={() => onClose()}
        onCancel={onClose}
      />
    </ModalFrame>
  )
}

/* ------------------------------------------------------------------ */
/* MoveGroupModal                                                      */
/* ------------------------------------------------------------------ */

export interface MoveGroupModalProps {
  group: GroupSpaceView
  onClose: () => void
}

export function MoveGroupModal({ group, onClose }: MoveGroupModalProps) {
  const t = useT()
  const state = useUiState()
  const titleId = useId()
  const busy = state.pending !== null
  const [currentPath, setCurrentPath] = useState<string | null>(null)
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [crossDisk, setCrossDisk] = useState<CrossDiskDetails | null>(null)

  const dirName = basename(group.path)
  const targetPath = selectedPath !== null ? joinPath(selectedPath, dirName) : null
  const sameLocation = targetPath !== null && targetPath === group.path

  const runMove = async (confirmCrossDisk: boolean): Promise<void> => {
    if (targetPath === null || busy || sameLocation) return
    setError(null)
    try {
      const res = await withPending('move-group', async () => {
        const result = await api.moveGroup(group.id, targetPath, confirmCrossDisk)
        await refresh()
        return result
      })
      if (!res.ran) return
      pushToast('success', t('browser.toastMoved', { name: group.name, path: res.value.to }))
      setCrossDisk(null)
      onClose()
    } catch (err) {
      if (!confirmCrossDisk && err instanceof api.ApiError && err.code === 'cross-disk-confirm-required') {
        setCrossDisk(readCrossDiskDetails(err.details) ?? {})
        return
      }
      setError(describeError(err))
    }
  }

  const details = crossDisk ?? {}
  const fileCount = numberOrUndefined(details.fileCount) ?? numberOrUndefined(details.files) ?? numberOrUndefined(details.totalFiles)
  const totalBytes = numberOrUndefined(details.totalBytes) ?? numberOrUndefined(details.bytes)
  const affectedWorkspaces = numberOrUndefined(details.affectedWorkspaces) ?? group.workspaceCount
  const affectedSessions = numberOrUndefined(details.ungroupedSessions) ?? group.sessionCount

  return (
    <>
      <ModalFrame
        titleId={titleId}
        title={t('browser.moveTitle', { name: group.name })}
        subtitle={t('browser.moveSubtitle')}
        size="lg"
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
              disabled={busy || targetPath === null || sameLocation}
              onClick={() => { void runMove(false) }}
            >
              {busy && crossDisk === null && <span className="wg-spinner" aria-hidden={true} />}
              {busy && crossDisk === null ? t('browser.moving') : t('browser.move')}
            </button>
          </>
        }
      >
        <div className="wg-field">
          <span className="wg-label">{t('browser.currentPath')}</span>
          <div className="wg-readonly-path" title={group.path}>{group.path}</div>
        </div>

        <div className="wg-field">
          <span className="wg-label">{t('browser.newParent')}</span>
          <DirectoryBrowser
            initialPath={parentPath(group.path)}
            busy={busy}
            onPathChange={(next) => {
              setCurrentPath(next)
              setSelectedPath(null)
              setError(null)
            }}
            selectCurrent={{
              label: t('common.selectCurrentDirectory'),
              selected: selectedPath !== null && selectedPath === currentPath,
              disabled: busy,
              onSelect: (picked) => {
                setSelectedPath(picked)
                setError(null)
              },
            }}
          />
        </div>

        <div className="wg-field">
          <span className="wg-label">{t('browser.newPath')}</span>
          <div className={cx('wg-readonly-path', targetPath === null && 'wg-readonly-path--muted')} title={targetPath ?? undefined}>
            {targetPath ?? t('browser.noTargetSelected')}
          </div>
          {sameLocation && (
            <div className="wg-alert wg-alert--warn" role="status">
              {t('browser.samePath')}
            </div>
          )}
        </div>

        {error !== null && crossDisk === null && (
          <div className="wg-alert wg-alert--error" role="alert">
            {error}
          </div>
        )}
      </ModalFrame>

      {crossDisk !== null && targetPath !== null && (
        <ConfirmDialog
          title={t('browser.crossDiskTitle')}
          subtitle={t('browser.crossDiskSubtitle')}
          confirmLabel={t('browser.crossDiskConfirm')}
          busyLabel={t('browser.moving')}
          tone="primary"
          busy={busy}
          error={error}
          onCancel={() => {
            if (busy) return
            setCrossDisk(null)
            setError(null)
          }}
          onConfirm={() => {
            void runMove(true)
          }}
        >
          <p className="wg-confirm__lead">
            {t('browser.crossDiskDesc')}
          </p>
          <dl className="wg-detail-list">
            <div className="wg-detail-list__row">
              <dt>{t('browser.sourceDir')}</dt>
              <dd title={typeof details.from === 'string' ? details.from : group.path}>
                {typeof details.from === 'string' ? details.from : group.path}
              </dd>
            </div>
            <div className="wg-detail-list__row">
              <dt>{t('browser.targetDir')}</dt>
              <dd title={typeof details.to === 'string' ? details.to : targetPath}>
                {typeof details.to === 'string' ? details.to : targetPath}
              </dd>
            </div>
            <div className="wg-detail-list__row">
              <dt>{t('browser.affectedWorkspaces')}</dt>
              <dd>{t('browser.count', { count: affectedWorkspaces })}</dd>
            </div>
            <div className="wg-detail-list__row">
              <dt>{t('browser.affectedSessions')}</dt>
              <dd>{t('browser.affectedSessionsDesc', { count: affectedSessions })}</dd>
            </div>
            {fileCount !== undefined && (
              <div className="wg-detail-list__row">
                <dt>{t('browser.fileCount')}</dt>
                <dd>{t('browser.count', { count: fileCount })}</dd>
              </div>
            )}
            {totalBytes !== undefined && (
              <div className="wg-detail-list__row">
                <dt>{t('browser.totalSize')}</dt>
                <dd>{formatBytes(totalBytes)}</dd>
              </div>
            )}
          </dl>
        </ConfirmDialog>
      )}
    </>
  )
}
