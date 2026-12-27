import { usePreferences } from '../preferences'

export function ComingSoonPage() {
  const { t } = usePreferences()
  return (
    <div className="centered">
      <p className="notice">{t('comingSoon')}</p>
    </div>
  )
}
