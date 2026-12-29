import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MAX_CHAT_TITLE, useChats, type Chat } from '../chats'
import { usePreferences } from '../preferences'

export function RenameChatDialog({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const { t } = usePreferences()
  const { rename } = useChats()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [title, setTitle] = useState(chat.title)

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  function save(event: FormEvent) {
    event.preventDefault()
    rename(chat.id, title.trim())
    onClose()
  }

  // Outside the sidebar, which has its own colours.
  return createPortal(
    <dialog ref={dialog} className="dialog" aria-labelledby={titleId} onClose={onClose}>
      <form onSubmit={save}>
        <h2 id={titleId}>{t('renameChat')}</h2>
        <label className="field">
          {t('chatName')}
          <input
            dir="auto"
            autoFocus
            maxLength={MAX_CHAT_TITLE}
            value={title}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <div className="dialog-actions">
          <button type="button" className="button-secondary" onClick={onClose}>{t('cancel')}</button>
          <button className="button-primary" disabled={!title.trim()}>{t('save')}</button>
        </div>
      </form>
    </dialog>,
    document.body,
  )
}
