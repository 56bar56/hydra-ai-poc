import { X } from 'lucide-react'
import { useState } from 'react'
import type { KnowledgeDocument } from '../api/types'
import { useDocuments } from '../documents'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'

/** Says that a new version is processing or has failed, while the old one stays in use. */
export function ReplacementNote({ document: { id, name, replacement } }: { document: KnowledgeDocument }) {
  const { t } = usePreferences()
  const { cancelReplacement } = useDocuments()
  const { can } = useLogin()
  const [failed, setFailed] = useState(false)
  if (!replacement) return null

  const isFailed = replacement.status === 'failed'
  const label = t(isFailed ? 'hideReplacementError' : 'cancelReplacement', { name })

  async function cancel() {
    setFailed(false)
    try {
      await cancelReplacement(id)
    } catch {
      setFailed(true)
    }
  }

  return (
    <div className={isFailed ? 'replacement error-text' : 'replacement'}>
      <span>
        {t(isFailed ? 'replacementFailed' : 'replacementProcessing')}
        {isFailed && <> {t(`error_${replacement.error ?? 'internal'}`)}</>}
        {failed && <strong role="alert"> {t('actionFailed')}</strong>}
      </span>
      {can('documents') && (
        <button className="icon-button" onClick={() => void cancel()} aria-label={label} title={t(isFailed ? 'dismiss' : 'cancel')}>
          <X size={14} />
        </button>
      )}
    </div>
  )
}
