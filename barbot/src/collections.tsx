import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import { api } from './api/client'
import type { Collection, CollectionDetails } from './api/types'
import { useApi } from './api/useApi'

interface Collections {
  /** null until they are loaded, and when the server has no collections API. */
  collections: Collection[] | null
  failed: boolean
  create: (details: CollectionDetails) => Promise<void>
  edit: (id: string, details: CollectionDetails) => Promise<void>
  remove: (id: string) => Promise<void>
  /** Puts the document in exactly these collections. */
  assign: (documentId: string, collectionIds: string[]) => Promise<void>
  /** Puts the document in one more collection. It stays in the others. */
  addTo: (documentId: string, collectionId: string) => Promise<void>
}

const CollectionsContext = createContext<Collections | null>(null)

export function CollectionsProvider({ children }: { children: ReactNode }) {
  const { data: collections, failed, reload, update } = useApi(api.listCollections)

  const create = useCallback(
    async (details: CollectionDetails) => {
      const added = await api.createCollection(details)
      update((current) => [...current.filter(({ id }) => id !== added.id), added])
      reload()
    },
    [reload, update],
  )

  const edit = useCallback(
    async (id: string, details: CollectionDetails) => {
      const changed = await api.updateCollection(id, details)
      update((current) => current.map((item) => (item.id === id ? changed : item)))
      reload()
    },
    [reload, update],
  )

  const remove = useCallback(
    async (id: string) => {
      await api.deleteCollection(id)
      update((current) => current.filter((item) => item.id !== id))
      reload()
    },
    [reload, update],
  )

  const assign = useCallback(
    async (documentId: string, collectionIds: string[]) => {
      await api.setDocumentCollections(documentId, collectionIds)
      update((current) =>
        current.map((item) => {
          const others = item.documentIds.filter((id) => id !== documentId)
          return { ...item, documentIds: collectionIds.includes(item.id) ? [...others, documentId] : others }
        }),
      )
      reload()
    },
    [reload, update],
  )

  const addTo = useCallback(
    async (documentId: string, collectionId: string) => {
      // The list on the screen can be a few seconds old, and assign replaces all collections of the document.
      const latest = await api.listCollections()
      const ids = latest.filter(({ documentIds }) => documentIds.includes(documentId)).map(({ id }) => id)
      if (!ids.includes(collectionId)) await assign(documentId, [...ids, collectionId])
    },
    [assign],
  )

  const value = useMemo(
    () => ({ collections, failed, create, edit, remove, assign, addTo }),
    [collections, failed, create, edit, remove, assign, addTo],
  )
  return <CollectionsContext value={value}>{children}</CollectionsContext>
}

export function useCollections(): Collections {
  const collections = useContext(CollectionsContext)
  if (!collections) throw new Error('useCollections must be used inside CollectionsProvider')
  return collections
}
