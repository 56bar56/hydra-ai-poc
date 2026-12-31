import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { MAX_COLLECTION_DESCRIPTION, MAX_COLLECTION_NAME, type Collection } from '../api/types'
import { useCollections } from '../collections'
import { usePreferences } from '../preferences'

interface Props {
  /** The collection to edit. A new one is created without it. */
  collection?: Collection
  onClose: () => void
}

export function CollectionDialog({ collection, onClose }: Props) {
  const { t } = usePreferences()
  const { create, edit } = useCollections()
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [name, setName] = useState(collection?.name ?? '')
  const [description, setDescription] = useState(collection?.description ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'collectionExists' | 'actionFailed' | null>(null)

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    const details = { name: name.trim(), description: description.trim() }
    try {
      await (collection ? edit(collection.id, details) : create(details))
      onClose()
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 409 ? 'collectionExists' : 'actionFailed')
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={`${id}-title`} onClose={onClose}>
      <form onSubmit={(event) => void save(event)}>
        <h2 id={`${id}-title`}>{t(collection ? 'editCollection' : 'newCollection')}</h2>
        <label className="field">
          {t('collectionName')}
          <input dir="auto" autoFocus maxLength={MAX_COLLECTION_NAME} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="field">
          {t('collectionDescription')}
          <textarea
            dir="auto"
            rows={2}
            maxLength={MAX_COLLECTION_DESCRIPTION}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        {error && <p className="alert" role="alert">{t(error)}</p>}
        <div className="dialog-actions">
          <button type="button" className="button-secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="button-primary" disabled={busy || !name.trim()}>{t(collection ? 'save' : 'create')}</button>
        </div>
      </form>
    </dialog>
  )
}
