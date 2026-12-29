import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ApiError } from '../api/client'
import { usePreferences } from '../preferences'

interface Props {
  title: string
  /** What is deleted. */
  name: string
  explanation: string
  confirmLabel: string
  /** For a change that can be undone. */
  harmless?: boolean
  /** What to say when it fails. */
  explainFailure?: (failure: unknown) => string
  onConfirm: () => Promise<void>
  onClose: () => void
}

export function DeleteDialog({ title, name, explanation, confirmLabel, harmless, explainFailure, onConfirm, onClose }: Props) {
  const { t } = usePreferences()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  async function confirm() {
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
      onClose()
    } catch (failure) {
      const refused = failure instanceof ApiError && failure.status === 403
      setError(explainFailure?.(failure) ?? t(refused ? 'notAllowed' : 'actionFailed'))
      setBusy(false)
    }
  }

  // Outside the sidebar, which has its own colours.
  return createPortal(
    <dialog ref={dialog} className="dialog" aria-labelledby={titleId} onClose={onClose}>
      <h2 id={titleId}>{title}</h2>
      <p>
        <bdi className="dialog-file">{name}</bdi>
      </p>
      <p>{explanation}</p>
      {error && <p className="alert" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button-secondary" onClick={onClose}>{t('cancel')}</button>
        <button className={harmless ? 'button-primary' : 'button-danger'} onClick={() => void confirm()} disabled={busy}>{confirmLabel}</button>
      </div>
    </dialog>,
    document.body,
  )
}
