import { usePreferences, type Theme } from '../preferences'
import type { Language } from '../translations'

export function SettingsPage() {
  const { t, language, setLanguage, theme, setTheme } = usePreferences()
  return (
    <div className="settings">
      <label>
        {t('language')}
        <select value={language} onChange={(event) => setLanguage(event.target.value as Language)}>
          <option value="he">עברית</option>
          <option value="en">English</option>
        </select>
      </label>
      <label>
        {t('theme')}
        <select value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
          <option value="light">{t('light')}</option>
          <option value="dark">{t('dark')}</option>
        </select>
      </label>
    </div>
  )
}
