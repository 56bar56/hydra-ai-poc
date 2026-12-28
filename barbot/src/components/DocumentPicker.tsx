import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { useDocuments } from '../documents'
import { usePreferences } from '../preferences'
import { TypeBadge } from './TypeBadge'

interface Props {
  chosen: string[]
  onChoose: (ids: string[]) => void
  onClose: () => void
}

/** Chooses which documents to search. Only ready ones can be searched, so only they are listed. */
export function DocumentPicker({ chosen: initial, onChoose, onClose }: Props) {
  const { t } = usePreferences()
  const { documents } = useDocuments()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [name, setName] = useState('')
  const [chosen, setChosen] = useState(() => new Set(initial))

  const ready = documents?.filter(({ status }) => status === 'ready') ?? []
  const visible = ready.filter((document) => document.name.toLowerCase().includes(name.trim().toLowerCase()))
  const ids = ready.map(({ id }) => id).filter((id) => chosen.has(id))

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

  function save(event: FormEvent) {
    event.preventDefault()
    if (ids.length === 0) return
    onClose()
    onChoose(ids)
  }

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={titleId} onClose={onClose}>
      <form onSubmit={save}>
        <h2 id={titleId}>{t('chooseDocumentsTitle')}</h2>
        <div className="field">
          <input
            type="search"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('filterByName')}
            aria-label={t('filterByName')}
          />
        </div>
        <div className="document-options">
          {visible.map((document) => (
            <label key={document.id} className="model-option">
              <input type="checkbox" checked={chosen.has(document.id)} onChange={() => toggle(document.id)} />
              <bdi className="file-name">{document.name}</bdi>
              <TypeBadge type={document.type} />
            </label>
          ))}
          {visible.length === 0 && <p className="table-message">{t(ready.length ? 'noMatches' : 'nothingToSearch')}</p>}
        </div>
        <div className="dialog-actions">
          <span className="dialog-count" role="status">{t('chosenCount', { count: String(ids.length) })}</span>
          <button type="button" className="button-secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="button-primary" disabled={ids.length === 0}>{t('useScope')}</button>
        </div>
      </form>
    </dialog>
  )
}
