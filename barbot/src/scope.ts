import { useCallback } from 'react'
import { useCollections } from './collections'
import { useDocuments } from './documents'
import { usePreferences } from './preferences'

/** What a question searches. */
export type Scope = { kind: 'all' } | { kind: 'collection'; id: string } | { kind: 'documents'; ids: string[] }

export const ALL_DOCUMENTS: Scope = { kind: 'all' }

/** A scope with the documents that are in it right now. */
export interface ResolvedScope {
  scope: Scope
  /** Ready to show. */
  name: string
  /** The documents to search, or null for all of them. */
  documentIds: string[] | null
  /** How many documents are searched. Missing until the documents are loaded. */
  readyCount?: number
}

export function isSameScope(a: Scope, b: Scope): boolean {
  if (a.kind === 'collection' && b.kind === 'collection') return a.id === b.id
  if (a.kind === 'documents' && b.kind === 'documents') {
    return a.ids.length === b.ids.length && a.ids.every((id) => b.ids.includes(id))
  }
  return a.kind === 'all' && b.kind === 'all'
}

/** A limited scope needs at least one document. Otherwise there is nothing to answer from. */
export const isBlocked = ({ scope, readyCount }: ResolvedScope) => scope.kind !== 'all' && !readyCount

/** Finds the documents of a scope. It runs for each question, so changes to a collection count at once. */
export function useResolveScope(): (scope: Scope) => ResolvedScope {
  const { t } = usePreferences()
  const { documents } = useDocuments()
  const { collections } = useCollections()

  return useCallback(
    (scope) => {
      const ready = documents?.filter(({ status }) => status === 'ready')
      if (scope.kind === 'all') {
        return { scope, name: t('allDocuments'), documentIds: null, readyCount: ready?.length }
      }

      const collection = scope.kind === 'collection' ? collections?.find(({ id }) => id === scope.id) : undefined
      const ids = scope.kind === 'documents' ? scope.ids : (collection?.documentIds ?? [])
      const chosen = ready?.filter(({ id }) => ids.includes(id)) ?? []
      const isLoaded = documents && (scope.kind === 'documents' || collections)
      const name =
        scope.kind === 'collection'
          ? (collection?.name ?? t(collections ? 'deletedCollection' : 'loading'))
          : chosen.length === 1
            ? chosen[0].name
            : t('chosenDocuments', { count: String(chosen.length) })
      return {
        scope,
        name,
        documentIds: chosen.map(({ id }) => id),
        readyCount: isLoaded ? chosen.length : undefined,
      }
    },
    [collections, documents, t],
  )
}
