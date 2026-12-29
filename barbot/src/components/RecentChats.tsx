import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { useRef, useState, type CSSProperties } from 'react'
import { NavLink } from 'react-router-dom'
import { useChats, type Chat } from '../chats'
import { usePreferences } from '../preferences'
import { DeleteDialog } from './DeleteDialog'
import { RenameChatDialog } from './RenameChatDialog'

/** The saved chats, in the sidebar. */
export function RecentChats({ onNavigate }: { onNavigate: () => void }) {
  const { t } = usePreferences()
  const { chats, loading, notSaved, remove } = useChats()
  const [renaming, setRenaming] = useState<Chat | null>(null)
  const [deleting, setDeleting] = useState<Chat | null>(null)

  return (
    <div className="recent">
      <h2>{t('recent')}</h2>
      {notSaved && <p className="recent-warning" role="alert">{t('chatsNotSaved')}</p>}
      {chats.length === 0 ? (
        !loading && <p>{t('noChats')}</p>
      ) : (
        <nav className="nav" aria-label={t('recent')}>
          {chats.map((chat) => (
            <div key={chat.id} className="chat-row">
              <NavLink to={`/chat/${chat.id}`} onClick={onNavigate} title={chat.title}>
                <span className="chat-title" dir="auto">{chat.title}</span>
              </NavLink>
              <ChatMenu chat={chat} onRename={() => setRenaming(chat)} onDelete={() => setDeleting(chat)} />
            </div>
          ))}
        </nav>
      )}
      {renaming && <RenameChatDialog chat={renaming} onClose={() => setRenaming(null)} />}
      {deleting && (
        <DeleteDialog
          title={t('deleteChatTitle')}
          name={deleting.title}
          explanation={t('deleteChatExplanation')}
          confirmLabel={t('delete')}
          onConfirm={async () => remove(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  )
}

interface MenuProps {
  chat: Chat
  onRename: () => void
  onDelete: () => void
}

const MENU_HEIGHT = 84

function ChatMenu({ chat, onRename, onDelete }: MenuProps) {
  const { t } = usePreferences()
  /** Where the open menu is. The list scrolls, so a menu inside it would be cut off. */
  const [place, setPlace] = useState<CSSProperties | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const label = t('chatOptions', { name: chat.title })

  function toggle() {
    if (place) return setPlace(null)
    const { top, bottom, left, right } = button.current!.getBoundingClientRect()
    const below = bottom + MENU_HEIGHT < window.innerHeight
    const isRtl = document.documentElement.dir === 'rtl'
    setPlace({
      top: below ? bottom + 4 : top - MENU_HEIGHT - 4,
      ...(isRtl ? { left } : { right: document.documentElement.clientWidth - right }),
    })
  }

  function choose(action: () => void) {
    setPlace(null)
    button.current?.focus() // the dialog gives the focus back to it
    action()
  }

  return (
    <div
      className="chat-menu-area"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPlace(null)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !place) return
        event.stopPropagation() // on a narrow screen it would also close the sidebar
        setPlace(null)
        button.current?.focus()
      }}
    >
      <button ref={button} className="icon-button" aria-expanded={!!place} aria-label={label} title={t('options')} onClick={toggle}>
        <MoreHorizontal size={16} />
      </button>
      {place && (
        <div className="chat-menu" role="group" aria-label={label} style={place}>
          <button autoFocus onClick={() => choose(onRename)}>
            <Pencil size={15} />
            {t('rename')}
          </button>
          <button onClick={() => choose(onDelete)}>
            <Trash2 size={15} />
            {t('delete')}
          </button>
        </div>
      )}
    </div>
  )
}
