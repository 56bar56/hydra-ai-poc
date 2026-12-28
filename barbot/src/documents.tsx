import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, ApiError } from './api/client'
import { documentTypeOf, MAX_FILE_BYTES, type KnowledgeDocument, type RejectReason } from './api/types'
import { useApi } from './api/useApi'
import { useCollections } from './collections'

const MAX_PARALLEL_UPLOADS = 3

export type UploadError = RejectReason | 'upload_failed' | 'same_content' | 'document_removed' | 'not_in_collection'

/** A file that is not in the knowledge base yet: waiting, uploading or refused. */
export interface Upload {
  key: number
  file: File
  /** 0 to 1 */
  progress: number
  error: UploadError | null
  /** The document that this file is a new version of, or null for a new document. */
  replaces: { id: string; name: string } | null
  /**
   * What the user must decide before the file is sent. "same_name": the file has the name of an existing
   * document. "confirm": the user chose this file as a new version.
   */
  question: 'same_name' | 'confirm' | null
  /** The collection to put the document in, or null for none. */
  collectionId: string | null
  /** Set when the file has arrived, but is not in its collection yet. */
  documentId: string | null
}

interface Documents {
  documents: KnowledgeDocument[] | null
  failed: boolean
  uploads: Upload[]
  upload: (files: File[], collectionId?: string | null) => void
  /** Adds a file as a new version. The user confirms it with `answer`. */
  replace: (document: KnowledgeDocument, file: File) => void
  answer: (key: number, choice: 'replace' | 'keep_both') => void
  cancelReplacement: (id: string) => Promise<void>
  retryUpload: (key: number) => void
  dismissUpload: (key: number) => void
  retry: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
}

const DocumentsContext = createContext<Documents | null>(null)

export const isBusy = ({ status }: KnowledgeDocument) => status === 'uploading' || status === 'processing'

/** Older servers do not send a version, and cannot replace documents. */
export const canReplace = ({ version }: KnowledgeDocument) => version !== undefined

export const isWorking = (document: KnowledgeDocument) => isBusy(document) || document.replacement?.status === 'processing'
const refreshFasterWhileBusy = (documents: KnowledgeDocument[] | null) => (documents?.some(isWorking) ? 1500 : 5000)

function replaceError(failure: unknown): UploadError {
  switch (failure instanceof ApiError && failure.status) {
    case 404: return 'document_removed'
    case 409: return 'same_content'
    case 413: return 'too_large'
    case 415: return 'unsupported_type'
    default: return 'upload_failed'
  }
}

function validate(file: File): UploadError | null {
  if (!documentTypeOf(file.name)) return 'unsupported_type'
  return file.size > MAX_FILE_BYTES ? 'too_large' : null
}

/** Holds the document list and running uploads, so uploads continue when the user changes screens. */
export function DocumentsProvider({ children }: { children: ReactNode }) {
  const { data: documents, failed, reload, update } = useApi(api.listDocuments, refreshFasterWhileBusy)
  const { addTo } = useCollections()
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
    async function finish(key: number, documentId: string | undefined, collectionId: string | null) {
      reload()
      if (documentId && collectionId) {
        patchUpload(key, { documentId })
        try {
          await addTo(documentId, collectionId)
        } catch {
          patchUpload(key, { error: 'not_in_collection' })
          return
        }
      }
      dismissUpload(key)
    }

    async function send({ key, file, replaces, collectionId, documentId }: Upload) {
      const onProgress = (progress: number) => patchUpload(key, { progress })
      try {
        if (documentId) {
          await finish(key, documentId, collectionId)
          return
        }
        if (replaces) {
          const document = await api.replaceDocument(replaces.id, file, onProgress)
          update((current) => current.map((item) => (item.id === document.id ? document : item)))
          await finish(key, document.id, collectionId)
          return
        }
        const result = await api.uploadDocument(file, onProgress)
        const rejected = result.rejected[0]
        if (rejected) {
          patchUpload(key, { error: rejected.reason })
          return
        }
        const added = new Set(result.accepted.map(({ id }) => id))
        update((current) => [...result.accepted, ...current.filter(({ id }) => !added.has(id))])
        await finish(key, result.accepted[0]?.id, collectionId)
      } catch (failure) {
        const error = replaces ? replaceError(failure) : 'upload_failed'
        if (replaces && collectionId && error === 'same_content') {
          // The document is already here, so it only has to go into the collection.
          await finish(key, replaces.id, collectionId)
        } else {
          patchUpload(key, { error })
        }
      } finally {
        active.current--
        startUploads()
      }
    }

    while (active.current < MAX_PARALLEL_UPLOADS && queue.current.length > 0) {
      active.current++
      void send(queue.current.shift()!)
    }
  }, [addTo, dismissUpload, patchUpload, reload, update])

  const add = useCallback(
    (items: Pick<Upload, 'file' | 'replaces' | 'question' | 'collectionId'>[]) => {
      const added = items.map((item) => ({
        ...item, key: nextKey.current++, progress: 0, error: validate(item.file), documentId: null,
      }))
      setUploads((current) => [...current, ...added])
      queue.current.push(...added.filter(({ error, question }) => !error && !question))
      startUploads()
    },
    [startUploads],
  )

  const upload = useCallback(
    (files: File[], collectionId: string | null = null) => {
      add(
        files.map((file) => {
          const name = file.name.toLowerCase()
          const existing = documents?.find((document) => canReplace(document) && document.name.toLowerCase() === name)
          return {
            file,
            replaces: existing ? { id: existing.id, name: existing.name } : null,
            question: existing ? 'same_name' : null,
            collectionId,
          }
        }),
      )
    },
    [add, documents],
  )

  const replace = useCallback(
    ({ id, name }: KnowledgeDocument, file: File) =>
      add([{ file, replaces: { id, name }, question: 'confirm', collectionId: null }]),
    [add],
  )

  const answer = useCallback(
    (key: number, choice: 'replace' | 'keep_both') => {
      const item = uploads.find((candidate) => candidate.key === key)
      if (!item?.question) return
      const decided = { ...item, question: null, replaces: choice === 'replace' ? item.replaces : null }
      patchUpload(key, decided)
      queue.current.push(decided)
      startUploads()
    },
    [patchUpload, startUploads, uploads],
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

  const cancelReplacement = useCallback(
    async (id: string) => {
      await api.cancelReplacement(id)
      update((current) => current.map((item) => (item.id === id ? { ...item, replacement: null } : item)))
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
    () => ({
      documents, failed, uploads, upload, replace, answer, cancelReplacement, retryUpload, dismissUpload, retry, remove,
    }),
    [documents, failed, uploads, upload, replace, answer, cancelReplacement, retryUpload, dismissUpload, retry, remove],
  )
  return <DocumentsContext value={value}>{children}</DocumentsContext>
}

export function useDocuments(): Documents {
  const documents = useContext(DocumentsContext)
  if (!documents) throw new Error('useDocuments must be used inside DocumentsProvider')
  return documents
}
