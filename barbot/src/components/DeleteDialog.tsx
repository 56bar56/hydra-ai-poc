import { useEffect, useId, useRef, useState } from 'react'
import type { KnowledgeDocument } from '../api/types'
import { useDocuments } from '../documents'
import { usePreferences } from '../preferences'

interface Props {
  document: KnowledgeDocument
  onClose: () => void
}

export function DeleteDialog({ document, onClose }: Props) {
  const { t } = usePreferences()
  const { remove } = useDocuments()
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
      await remove(document.id)
      onClose()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={titleId} onClose={onClose}>
      <h2 id={titleId}>{t('removeTitle')}</h2>
      <p>
        <bdi className="dialog-file">{document.name}</bdi>
      </p>
      <p>{t('removeExplanation')}</p>
      {failed && <p className="alert" role="alert">{t('actionFailed')}</p>}
      <div className="dialog-actions">
        <button className="button-secondary" onClick={onClose}>{t('cancel')}</button>
        <button className="button-danger" onClick={() => void confirm()} disabled={busy}>{t('remove')}</button>
      </div>
    </dialog>
  )
}
