import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { translations, type Language, type TranslationKey } from './translations'

export type Theme = 'light' | 'dark'

interface Preferences {
  language: Language
  setLanguage: (language: Language) => void
  theme: Theme
  setTheme: (theme: Theme) => void
  t: (key: TranslationKey, values?: Record<string, string>) => string
}

const PreferencesContext = createContext<Preferences | null>(null)

function initialTheme(): Theme {
  const saved = localStorage.getItem('barbot.theme')
  if (saved === 'light' || saved === 'dark') return saved
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() =>
    localStorage.getItem('barbot.language') === 'en' ? 'en' : 'he',
  )
  const [theme, setTheme] = useState<Theme>(initialTheme)

  useEffect(() => {
    localStorage.setItem('barbot.language', language)
    document.documentElement.lang = language
    document.documentElement.dir = language === 'he' ? 'rtl' : 'ltr'
  }, [language])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  const value = useMemo<Preferences>(
    () => ({
      language,
      setLanguage,
      theme,
      setTheme(next) {
        localStorage.setItem('barbot.theme', next)
        setTheme(next)
      },
      t: (key, values = {}) =>
        translations[language][key].replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match),
    }),
    [language, theme],
  )

  return <PreferencesContext value={value}>{children}</PreferencesContext>
}

export function usePreferences(): Preferences {
  const preferences = useContext(PreferencesContext)
  if (!preferences) throw new Error('usePreferences must be used inside PreferencesProvider')
  return preferences
}
