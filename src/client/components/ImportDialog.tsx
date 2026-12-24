/** First-run initialization / manual import from an existing DSH workspace.json. */
import { useEffect, useId, useRef, useState } from 'react'
import * as api from '../api'
import { pushToast, refresh, useUiState, withPending } from '../store'
import type { ImportPreview } from '../../contract'
import { describeError } from '../util'
import { useT } from '../i18n'
import { FolderGroupIcon } from './icons'
import { ModalFrame } from './Modal'

export interface ImportDialogProps {
  firstRun: boolean
  onClose: () => void
}

export function ImportDialog(props: ImportDialogProps) {
  const { firstRun, onClose } = props
  const t = useT()
  const titleId = useId()
  const state = useUiState()
  const pending = state.pending !== null
  const [sourcePath, setSourcePath] = useState('')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const loadSeq = useRef(0)

  const load = async (path?: string): Promise<void> => {
    const seq = ++loadSeq.current
    setLoading(true)
    setError(null)
    try {
      const next = await api.importPreview(path)
      if (seq !== loadSeq.current) return
      setPreview(next)
      setSourcePath(next.sourcePath)
      setLoading(false)
    } catch (err) {
      if (seq !== loadSeq.current) return
      setPreview(null)
      setError(describeError(err))
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = async (): Promise<void> => {
    if (pending || loading) return
    setError(null)
    const target = sourcePath.trim()
    try {
      const res = await withPending('import', () => api.importWorkspaces(target === '' ? undefined : target))
      if (!res.ran) return
      await refresh()
      const result = res.value
      const skippedText = result.skipped.length > 0 ? t('import.toastSkipped', { count: result.skipped.length }) : ''
      pushToast('success', t('import.toast', {
        groups: result.created.length,
        workspaces: result.importedWorkspaces,
        skipped: skippedText,
      }))
      onClose()
    } catch (err) {
      setError(describeError(err))
    }
  }

  const candidateCount = preview?.candidates.length ?? 0
  const workspaceTotal = preview?.candidates.reduce((sum, c) => sum + c.workspaceCount, 0) ?? 0
  const canImport = !loading && preview !== null && preview.exists && candidateCount > 0

  return (
    <ModalFrame
      titleId={titleId}
      size="lg"
      title={firstRun ? t('import.firstRunTitle') : t('import.manualTitle')}
      subtitle={firstRun
        ? t('import.firstRunSubtitle')
        : t('import.manualSubtitle')}
      onClose={onClose}
      closeLabel={firstRun ? t('import.firstRunClose') : t('import.manualClose')}
      footer={(
        <>
          {firstRun && (
            <button type="button" className="wg-btn wg-btn--outline" disabled={pending} onClick={onClose}>
              {t('import.skip')}
            </button>
          )}
          <div className="wg-modal__inline-actions">
            {!firstRun && (
              <button type="button" className="wg-btn wg-btn--outline" disabled={pending} onClick={onClose}>
                {t('common.cancel')}
              </button>
            )}
            <button
              type="button"
              className="wg-btn wg-btn--primary"
              disabled={!canImport || pending}
              onClick={() => { void submit() }}
            >
              {firstRun ? t('import.firstRunConfirm') : t('import.confirm')}
              {canImport ? t('import.groupCount', { count: candidateCount }) : ''}
            </button>
          </div>
        </>
      )}
    >
      <div className="wg-field">
        <label className="wg-label" htmlFor={titleId + '-source'}>{t('import.sourceLabel')}</label>
        <div className="wg-modal__inline-actions">
          <input
            id={titleId + '-source'}
            className="wg-input"
            type="text"
            value={sourcePath}
            placeholder="$DSH_HOME/storages/workspace.json"
            disabled={pending || loading}
            onChange={(event) => setSourcePath(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void load(sourcePath.trim() || undefined) } }}
          />
          <button
            type="button"
            className="wg-btn wg-btn--outline"
            disabled={pending || loading}
            onClick={() => { void load(sourcePath.trim() || undefined) }}
          >
            {t('import.read')}
          </button>
        </div>
        <div className="wg-hint">{t('import.sourceHint')}</div>
      </div>

      {error !== null && (
        <div className="wg-alert wg-alert--error" role="alert"><span className="wg-alert__text">{error}</span></div>
      )}

      {loading && (
        <div className="wg-empty"><span className="wg-spinner" aria-hidden={true} />{t('import.loading')}</div>
      )}

      {!loading && preview !== null && !preview.exists && (
        <div className="wg-empty">
          <FolderGroupIcon width={28} height={28} />
          <div className="wg-empty__title">{t('import.notFoundTitle')}</div>
          <div className="wg-empty__desc">{t('import.notFoundDesc', { path: preview.sourcePath })}</div>
        </div>
      )}

      {!loading && preview !== null && preview.exists && candidateCount === 0 && (
        <div className="wg-empty">
          <div className="wg-empty__title">{t('import.noCandidatesTitle')}</div>
          <div className="wg-empty__desc">{t('import.noCandidatesDesc', { total: preview.totalWorkspaces })}</div>
        </div>
      )}

      {!loading && preview !== null && candidateCount > 0 && (
        <>
          <div className="wg-alert wg-alert--success">
            <span className="wg-alert__text">
              {t('import.summary', { groups: candidateCount, included: workspaceTotal, total: preview.totalWorkspaces })}
            </span>
          </div>
          <div className="wg-import-list" role="list">
            {preview.candidates.map((candidate) => (
              <div key={candidate.path} className="wg-import-item" role="listitem">
                <div className="wg-import-item__head">
                  <span className="wg-import-item__name" title={candidate.name}>{candidate.name}</span>
                  {candidate.isDefaultCandidate && <span className="wg-badge wg-badge--default">{t('import.defaultBadge')}</span>}
                  <span className="wg-badge wg-badge--count">{t('import.countBadge', { workspaces: candidate.workspaceCount, sessions: candidate.sessionCount })}</span>
                </div>
                <div className="wg-import-item__path" title={candidate.path}>{candidate.path}</div>
              </div>
            ))}
          </div>
        </>
      )}

      {!loading && preview !== null && preview.skipped.length > 0 && (
        <details className="wg-import-skipped">
          <summary>{t('import.skippedSummary', { count: preview.skipped.length })}</summary>
          <ul>
            {preview.skipped.map((entry) => (
              <li key={entry.path}><code>{entry.path}</code> — {entry.reasonCode === 'conflict' ? t('import.skippedReasonConflict', { name: entry.reasonName ?? '' }) : entry.reasonCode === 'covered' ? t('import.skippedReasonCovered', { name: entry.reasonName ?? '' }) : entry.reason} ({t('import.skippedCount', { count: entry.workspaceCount })})</li>
            ))}
          </ul>
        </details>
      )}
    </ModalFrame>
  )
}
