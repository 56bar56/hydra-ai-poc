import { useEffect, useId, useRef } from 'react'
import { usePreferences } from '../preferences'

/** Covers the page until someone logs in again. It cannot be closed, because nothing behind it works. */
export function LoginEndedDialog({ onLogin }: { onLogin: () => void }) {
  const { t } = usePreferences()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal?.()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="dialog"
      aria-labelledby={titleId}
      closedby="none" // Escape does nothing
      // Browsers that do not know closedby can still close it.
      onCancel={(event) => event.preventDefault()}
      onClose={() => dialog.current?.showModal?.()}
    >
      <h2 id={titleId}>{t('loginEnded')}</h2>
      <p>{t('loginEndedHint')}</p>
      <div className="dialog-actions">
        <button className="button-primary" onClick={onLogin}>{t('logInAgain')}</button>
      </div>
    </dialog>
  )
}
