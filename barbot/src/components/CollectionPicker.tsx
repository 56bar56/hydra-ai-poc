import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { KnowledgeDocument } from '../api/types'
import { useCollections } from '../collections'
import { usePreferences } from '../preferences'
import { CollectionDot } from './CollectionDot'

interface Props {
  document: KnowledgeDocument
  onClose: () => void
}

/** Chooses which collections a document is in. */
export function CollectionPicker({ document, onClose }: Props) {
  const { t } = usePreferences()
  const { collections, assign } = useCollections()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [chosen, setChosen] = useState(
    () => new Set(collections?.filter((item) => item.documentIds.includes(document.id)).map(({ id }) => id)),
  )
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  function toggle(id: string) {
    setChosen((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setFailed(false)
    try {
      // Someone may have deleted a chosen collection while this was open.
      await assign(document.id, (collections ?? []).map(({ id }) => id).filter((id) => chosen.has(id)))
      onClose()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={titleId} onClose={onClose}>
      <form onSubmit={(event) => void save(event)}>
        <h2 id={titleId}>{t('chooseCollections')}</h2>
        <p>
          <bdi className="dialog-file">{document.name}</bdi>
        </p>
        {collections?.length ? (
          <div className="collection-options">
            {collections.map(({ id, name }) => (
              <label key={id} className="model-option">
                <input type="checkbox" checked={chosen.has(id)} onChange={() => toggle(id)} disabled={busy} />
                <CollectionDot id={id} />
                <bdi>{name}</bdi>
              </label>
            ))}
          </div>
        ) : (
          <p>
            {t('noCollections')} <Link className="text-button" to="/collections">{t('goToCollections')}</Link>
          </p>
        )}
        {failed && <p className="alert" role="alert">{t('actionFailed')}</p>}
        <div className="dialog-actions">
          <button type="button" className="button-secondary" onClick={onClose}>{t('cancel')}</button>
          {!!collections?.length && <button className="button-primary" disabled={busy}>{t('save')}</button>}
        </div>
      </form>
    </dialog>
  )
}
