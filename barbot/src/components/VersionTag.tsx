import type { KnowledgeDocument } from '../api/types'
import { usePreferences } from '../preferences'

/** Shown only for documents that were replaced at least once. */
export function VersionTag({ document: { version = 1 } }: { document: KnowledgeDocument }) {
  const { t } = usePreferences()
  return version > 1 ? <span className="version-tag">{t('version', { version: String(version) })}</span> : null
}
