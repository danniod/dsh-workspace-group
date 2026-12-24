/** Sidebar footer action: icon + label in the wide rail, icon only when collapsed. */
import { openPanel, useUiState } from '../store'
import { cx } from '../util'
import { useT } from '../i18n'
import { FolderGroupIcon } from './icons'

export interface FooterButtonProps {
  wide?: boolean
}

export function FooterButton({ wide = false }: FooterButtonProps) {
  const t = useT()
  const state = useUiState()
  return (
    <button
      type="button"
      className={cx('wg-footer-btn', wide ? 'wg-footer-btn--wide' : 'wg-footer-btn--rail')}
      aria-label={t('footer.aria')}
      title={t('footer.aria')}
      aria-haspopup="dialog"
      aria-expanded={state.panelOpen}
      onClick={() => openPanel()}
    >
      <FolderGroupIcon width={18} height={18} />
      {wide && <span className="wg-footer-btn__label">{t('footer.label')}</span>}
    </button>
  )
}
