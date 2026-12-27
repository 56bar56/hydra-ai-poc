import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from './api/client'
import { documentTypeOf, MAX_FILE_BYTES, type KnowledgeDocument, type RejectReason } from './api/types'
import { useApi } from './api/useApi'

const MAX_PARALLEL_UPLOADS = 3

export type UploadError = RejectReason | 'upload_failed'

/** A file that is not in the knowledge base yet: waiting, uploading or refused. */
export interface Upload {
  key: number
  file: File
  /** 0 to 1 */
  progress: number
  error: UploadError | null
}

interface Documents {
  documents: KnowledgeDocument[] | null
  failed: boolean
  uploads: Upload[]
  upload: (files: File[]) => void
  retryUpload: (key: number) => void
  dismissUpload: (key: number) => void
  retry: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
}

const DocumentsContext = createContext<Documents | null>(null)

export const isBusy = ({ status }: KnowledgeDocument) => status === 'uploading' || status === 'processing'

const refreshFasterWhileBusy = (documents: KnowledgeDocument[] | null) => (documents?.some(isBusy) ? 1500 : 5000)

function validate(file: File): UploadError | null {
  if (!documentTypeOf(file.name)) return 'unsupported_type'
  return file.size > MAX_FILE_BYTES ? 'too_large' : null
}

/** Holds the document list and running uploads, so uploads continue when the user changes screens. */
export function DocumentsProvider({ children }: { children: ReactNode }) {
  const { data: documents, failed, reload, update } = useApi(api.listDocuments, refreshFasterWhileBusy)
  const [uploads, setUploads] = useState<Upload[]>([])
  const queue = useRef<Upload[]>([])
  const active = useRef(0)
  const nextKey = useRef(1)

  const patchUpload = useCallback((key: number, patch: Partial<Upload>) => {
    setUploads((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  }, [])

  const dismissUpload = useCallback((key: number) => {
    setUploads((current) => current.filter((item) => item.key !== key))
  }, [])

  const startUploads = useCallback(() => {
    async function send({ key, file }: Upload) {
      try {
        const result = await api.uploadDocument(file, (progress) => patchUpload(key, { progress }))
        const rejected = result.rejected[0]
        if (rejected) {
          patchUpload(key, { error: rejected.reason })
          return
        }
        const added = new Set(result.accepted.map(({ id }) => id))
        update((current) => [...result.accepted, ...current.filter(({ id }) => !added.has(id))])
        dismissUpload(key)
        reload()
      } catch {
        patchUpload(key, { error: 'upload_failed' })
      } finally {
        active.current--
        startUploads()
      }
    }

    while (active.current < MAX_PARALLEL_UPLOADS && queue.current.length > 0) {
      active.current++
      void send(queue.current.shift()!)
    }
  }, [dismissUpload, patchUpload, reload, update])

  const upload = useCallback(
    (files: File[]) => {
      const added = files.map((file) => ({ key: nextKey.current++, file, progress: 0, error: validate(file) }))
      setUploads((current) => [...current, ...added])
      queue.current.push(...added.filter((item) => !item.error))
      startUploads()
    },
    [startUploads],
  )

  const retryUpload = useCallback(
    (key: number) => {
      const item = uploads.find((candidate) => candidate.key === key)
      if (!item?.error) return
      patchUpload(key, { progress: 0, error: null })
      queue.current.push(item)
      startUploads()
    },
    [patchUpload, startUploads, uploads],
  )

  const retry = useCallback(
    async (id: string) => {
      const document = await api.retryDocument(id)
      update((current) => current.map((item) => (item.id === id ? document : item)))
      reload()
    },
    [reload, update],
  )

  const remove = useCallback(
    async (id: string) => {
      await api.deleteDocument(id)
      update((current) => current.filter((item) => item.id !== id))
      reload()
    },
    [reload, update],
  )

  const value = useMemo(
    () => ({ documents, failed, uploads, upload, retryUpload, dismissUpload, retry, remove }),
    [documents, failed, uploads, upload, retryUpload, dismissUpload, retry, remove],
  )
  return <DocumentsContext value={value}>{children}</DocumentsContext>
}

export function useDocuments(): Documents {
  const documents = useContext(DocumentsContext)
  if (!documents) throw new Error('useDocuments must be used inside DocumentsProvider')
  return documents
}
