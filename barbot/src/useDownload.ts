import { useState } from 'react'
import { api, ApiError } from './api/client'
import type { KnowledgeDocument } from './api/types'
import type { TranslationKey } from './translations'

/** Checks first, because the browser does not show why a download failed. */
export function useDownload() {
  const [error, setError] = useState<TranslationKey | null>(null)

  async function download({ id, name }: KnowledgeDocument) {
    setError(null)
    try {
      await api.checkOriginal(id)
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 410 ? 'originalMissing' : 'actionFailed')
      return
    }
    const link = document.createElement('a')
    link.href = api.documentContentUrl(id)
    link.download = name
    link.click()
  }

  return { download, error }
}
