import { useEffect, useId, useRef, useState } from 'react'
import { usePreferences } from '../preferences'

interface Props {
  title: string
  /** What is deleted. */
  name: string
  explanation: string
  confirmLabel: string
  onConfirm: () => Promise<void>
  onClose: () => void
}

export function DeleteDialog({ title, name, explanation, confirmLabel, onConfirm, onClose }: Props) {
  const { t } = usePreferences()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  async function confirm() {
    setBusy(true)
    setFailed(false)
    try {
      await onConfirm()
      onClose()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={titleId} onClose={onClose}>
      <h2 id={titleId}>{title}</h2>
      <p>
        <bdi className="dialog-file">{name}</bdi>
      </p>
      <p>{explanation}</p>
      {failed && <p className="alert" role="alert">{t('actionFailed')}</p>}
      <div className="dialog-actions">
        <button className="button-secondary" onClick={onClose}>{t('cancel')}</button>
        <button className="button-danger" onClick={() => void confirm()} disabled={busy}>{confirmLabel}</button>
      </div>
    </dialog>
  )
}
