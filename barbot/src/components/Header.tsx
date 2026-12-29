import { Languages, Moon, PanelLeft, Sun } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { usePreferences } from '../preferences'
import type { TranslationKey } from '../translations'
import { ModelButton } from './ModelButton'
import { TokenMeter } from './TokenMeter'

const titles: Record<string, TranslationKey> = {
  documents: 'documents',
  collections: 'collections',
  search: 'search',
  members: 'members',
  settings: 'settings',
}

interface Props {
  sidebarOpen: boolean
  onOpenSidebar: () => void
}

export function Header({ sidebarOpen, onOpenSidebar }: Props) {
  const { t, language, setLanguage, theme, setTheme } = usePreferences()
  const { pathname } = useLocation()
  const nextLanguage = language === 'he' ? 'en' : 'he'
  const themeLabel = t(theme === 'dark' ? 'lightTheme' : 'darkTheme')

  return (
    <header className="header">
      {!sidebarOpen && (
        <button className="icon-button" onClick={onOpenSidebar} aria-label={t('openSidebar')} title={t('openSidebar')}>
          <PanelLeft className="flip-rtl" size={17} />
        </button>
      )}
      <h1>{t(titles[pathname.split('/')[1]] ?? 'chat')}</h1>
      <ModelButton />
      <TokenMeter />
      <button
        className="language-button"
        lang={nextLanguage}
        onClick={() => setLanguage(nextLanguage)}
        aria-label={t('switchLanguage')}
        title={t('switchLanguage')}
      >
        <Languages size={16} />
        {nextLanguage === 'he' ? 'עב' : 'EN'}
      </button>
      <button
        className="icon-button"
        onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        aria-label={themeLabel}
        title={themeLabel}
      >
        {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
      </button>
    </header>
  )
}
