import { Logo } from '../components/Logo'
import { usePreferences } from '../preferences'

export function ChatPage() {
  const { t } = usePreferences()
  return (
    <div className="centered">
      <Logo large />
      <h2>{t('chatTitle')}</h2>
      <p>{t('chatSubtitle')}</p>
      <p className="notice">{t('comingSoon')}</p>
    </div>
  )
}
