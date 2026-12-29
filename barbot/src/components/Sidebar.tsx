import { FileText, Layers, MessageSquare, PanelLeft, Plus, Search, Settings2, Users } from 'lucide-react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useChats } from '../chats'
import { useCollections } from '../collections'
import { useDocuments } from '../documents'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'
import { Brand } from './Brand'
import { PersonRow } from './PersonRow'
import { Sky } from './Sky'
import { StorageMeter } from './StorageMeter'

interface Props {
  onClose: () => void
  onNavigate: () => void
}

export function Sidebar({ onClose, onNavigate }: Props) {
  const { t } = usePreferences()
  const { documents } = useDocuments()
  const { collections } = useCollections()
  const { chats } = useChats()
  const { me } = useLogin()
  const inChat = /^\/(chat\/|$)/.test(useLocation().pathname)

  return (
    <aside className="sidebar">
      <Sky />
      <div className="sidebar-top">
        <Brand />
        <button className="icon-button" onClick={onClose} aria-label={t('closeSidebar')} title={t('closeSidebar')}>
          <PanelLeft className="flip-rtl" size={17} />
        </button>
      </div>

      <Link className="button-primary" to="/" onClick={onNavigate}>
        <Plus size={16} />
        {t('newChat')}
      </Link>

      <nav className="nav" aria-label={t('mainNavigation')}>
        <Link to="/" className={inChat ? 'active' : undefined} onClick={onNavigate}>
          <MessageSquare size={17} />
          {t('chat')}
        </Link>
        <NavLink to="/documents" onClick={onNavigate}>
          <FileText size={17} />
          {t('documents')}
          {documents && <span className="nav-count">{documents.length}</span>}
        </NavLink>
        <NavLink to="/collections" onClick={onNavigate}>
          <Layers size={17} />
          {t('collections')}
          {collections && <span className="nav-count">{collections.length}</span>}
        </NavLink>
        <NavLink to="/search" onClick={onNavigate}>
          <Search size={17} />
          {t('search')}
        </NavLink>
      </nav>

      <div className="recent">
        <h2>{t('recent')}</h2>
        {chats.length === 0 ? (
          <p>{t('noChats')}</p>
        ) : (
          <nav className="nav" aria-label={t('recent')}>
            {chats.map(({ id, title }) => (
              <NavLink key={id} to={`/chat/${id}`} onClick={onNavigate} title={title}>
                <span className="chat-title" dir="auto">{title}</span>
              </NavLink>
            ))}
          </nav>
        )}
      </div>

      <div className="sidebar-bottom">
        <nav className="nav" aria-label={t('settings')}>
          {me?.role && (
            <NavLink to="/members" onClick={onNavigate}>
              <Users size={17} />
              {t('members')}
            </NavLink>
          )}
          <NavLink to="/settings" onClick={onNavigate}>
            <Settings2 size={17} />
            {t('settings')}
          </NavLink>
        </nav>
        <StorageMeter />
        <PersonRow />
      </div>
    </aside>
  )
}
