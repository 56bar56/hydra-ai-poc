import { X } from 'lucide-react'
import { usePreferences } from '../preferences'

/** The server refused something because of the person's role. */
export function RefusedNote({ onClose }: { onClose: () => void }) {
  const { t } = usePreferences()
  return (
    <div className="refused-note" role="alert">
      <span>{t('notAllowed')}</span>
      <button className="icon-button" onClick={onClose} aria-label={t('dismiss')} title={t('dismiss')}>
        <X size={16} />
      </button>
    </div>
  )
}
