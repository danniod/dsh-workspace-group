/** Shared modal chrome: backdrop, dialog role, Escape close, focus trap. */
import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { cx } from '../util'
import { useT } from '../i18n'
import { CloseIcon } from './icons'

export interface ModalFrameProps {
  titleId: string
  title: ReactNode
  subtitle?: ReactNode
  size?: 'sm' | 'md' | 'lg'
  /** When omitted the dialog cannot be dismissed with Escape / backdrop / close button. */
  onClose?: () => void
  closeLabel?: string
  showClose?: boolean
  initialFocusRef?: RefObject<HTMLElement | null>
  children: ReactNode
  footer?: ReactNode
  className?: string
  role?: 'dialog' | 'alertdialog'
}

/** Open modal stack (module-level) so only the topmost modal reacts to global Escape. */
const modalStack: number[] = []
let modalSeq = 0

export function ModalFrame(props: ModalFrameProps) {
  const t = useT()
  const {
    titleId,
    title,
    subtitle,
    size = 'md',
    onClose,
    closeLabel = t('modal.close'),
    showClose = true,
    initialFocusRef,
    children,
    footer,
    className,
    role = 'dialog',
  } = props
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const root = dialogRef.current
    if (root === null) return
    const explicit = initialFocusRef?.current ?? null
    if (explicit !== null) {
      explicit.focus()
    } else if (!root.contains(document.activeElement)) {
      const auto = root.querySelector<HTMLElement>('[autofocus], [data-autofocus]')
      if (auto !== null) auto.focus()
      else root.focus()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const id = ++modalSeq
    modalStack.push(id)
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.defaultPrevented) return
      if (modalStack[modalStack.length - 1] !== id) return
      const root = dialogRef.current
      if (root === null) return
      if (event.key === 'Escape') {
        const close = onCloseRef.current
        if (close === undefined) return
        event.preventDefault()
        close()
        return
      }
      if (event.key === 'Tab' && !root.contains(document.activeElement)) {
        // Focus fell back to body (e.g. after the focused control unmounted): pull it back inside.
        const first = root.querySelector<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        )
        event.preventDefault()
        if (first !== null) first.focus()
        else root.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      const index = modalStack.indexOf(id)
      if (index >= 0) modalStack.splice(index, 1)
    }
  }, [])

  const focusables = (): HTMLElement[] => {
    const root = dialogRef.current
    if (root === null) return []
    const nodes = root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )
    const result: HTMLElement[] = []
    nodes.forEach((node) => {
      if (node.offsetParent !== null || node === document.activeElement) result.push(node)
    })
    return result
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (onClose !== undefined) onClose()
      return
    }
    if (event.key !== 'Tab') return
    const list = focusables()
    const root = dialogRef.current
    if (list.length === 0) {
      event.preventDefault()
      if (root !== null) root.focus()
      return
    }
    const first = list[0]
    const last = list[list.length - 1]
    const active = document.activeElement
    if (event.shiftKey) {
      if (active === first || active === root || (root !== null && !root.contains(active))) {
        event.preventDefault()
        last.focus()
      }
    } else if (active === last || active === root) {
      event.preventDefault()
      first.focus()
    }
  }

  const handleMouseDown = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return
    if (onClose !== undefined) onClose()
  }

  return (
    <div className="wg-overlay" onMouseDown={handleMouseDown} onKeyDown={handleKeyDown}>
      <div
        ref={dialogRef}
        className={cx('wg-modal', 'wg-modal--' + size, className)}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="wg-modal__head">
          <div className="wg-modal__heading">
            <h2 id={titleId} className="wg-modal__title">
              {title}
            </h2>
            {subtitle !== undefined && <div className="wg-modal__sub">{subtitle}</div>}
          </div>
          {showClose && onClose !== undefined && (
            <button type="button" className="wg-icon-btn" aria-label={closeLabel} onClick={onClose}>
              <CloseIcon width={16} height={16} />
            </button>
          )}
        </header>
        <div className="wg-modal__body">{children}</div>
        {footer !== undefined && <footer className="wg-modal__foot">{footer}</footer>}
      </div>
    </div>
  )
}
