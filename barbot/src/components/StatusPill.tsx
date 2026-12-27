import type { DocumentStatus } from '../api/types'
import { usePreferences } from '../preferences'

export function StatusPill({ status }: { status: DocumentStatus }) {
  const { t } = usePreferences()
  return <span className={`status status-${status}`}>{t(`status_${status}`)}</span>
}
