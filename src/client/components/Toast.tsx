/** Fixed toast stack rendered inside the shell overlay slot. */
import { dismissToast, useUiState } from '../store'
import { cx } from '../util'
import { useT } from '../i18n'
import { CheckIcon, CloseIcon } from './icons'

export function ToastHost() {
  const t = useT()
  const state = useUiState()
  if (state.toasts.length === 0) return null
  return (
    <div className="wg-toasts" aria-live="polite" aria-atomic="false">
      {state.toasts.map((toast) => (
        <div
          key={toast.id}
          className={cx('wg-toast', 'wg-toast--' + toast.tone)}
          role={toast.tone === 'error' ? 'alert' : 'status'}
        >
          <span className="wg-toast__icon" aria-hidden={true}>
            {toast.tone === 'success' ? <CheckIcon width={14} height={14} /> : <span className="wg-toast__dot" />}
          </span>
          <span className="wg-toast__text">{toast.text}</span>
          <button
            type="button"
            className="wg-toast__close"
            aria-label={t('toast.close')}
            onClick={() => dismissToast(toast.id)}
          >
            <CloseIcon width={12} height={12} />
          </button>
        </div>
      ))}
    </div>
  )
}
