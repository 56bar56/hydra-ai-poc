import { MessageSquare, Search } from 'lucide-react'
import { type FormEvent, useCallback, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { DOCUMENT_TYPES, documentTypeOf, type SearchHit } from '../api/types'
import { useApi } from '../api/useApi'
import { useChats } from '../chats'
import { useCollections } from '../collections'
import { LocationLabel } from '../components/LocationLabel'
import { PassageText } from '../components/PassageText'
import { TypeBadge } from '../components/TypeBadge'
import { useDocuments } from '../documents'
import { passagePath } from '../format'
import { excerpt } from '../highlight'
import { usePreferences } from '../preferences'

const MAX_QUERY_LENGTH = 2000

/** Finds passages without writing an answer. The search is in the address, so "back" returns to the results. */
export function SearchPage() {
  const [searchParams] = useSearchParams()
  const query = searchParams.get('q') ?? ''
  return <SearchView key={query} query={query} />
}

function SearchView({ query }: { query: string }) {
  const { t } = usePreferences()
  const { documents } = useDocuments()
  const [text, setText] = useState(query)
  const [searchParams, setSearchParams] = useSearchParams()
  const nothingReady = documents && !documents.some(({ status }) => status === 'ready')

  function submit(event: FormEvent) {
    event.preventDefault()
    const next = text.trim()
    if (!next) return
    const params = new URLSearchParams(searchParams)
    params.set('q', next)
    setSearchParams(params)
  }

  return (
    <div className="documents search">
      <form className="search-box" role="search" onSubmit={submit}>
        <input
          type="search"
          dir={text ? 'auto' : undefined}
          autoFocus
          maxLength={MAX_QUERY_LENGTH}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchPlaceholder')}
        />
        <button className="button-primary" disabled={!text.trim()}>
          <Search size={16} />
          {t('search')}
        </button>
      </form>
      {nothingReady ? (
        <p className="table-message">
          {t('nothingToSearch')} <Link className="text-button" to="/documents">{t('uploadFiles')}</Link>
        </p>
      ) : query ? (
        <Results query={query} />
      ) : (
        <p className="table-message">{t('searchHint')}</p>
      )}
    </div>
  )
}

const loadOnce = () => null

function Results({ query }: { query: string }) {
  const { t } = usePreferences()
  const { collections } = useCollections()
  const { canChooseScope } = useChats()
  const load = useCallback((signal: AbortSignal) => api.search(query, signal), [query])
  const { data: hits, failed, reload } = useApi(load, loadOnce)
  const [searchParams, setSearchParams] = useSearchParams()
  const type = searchParams.get('type')
  const collection = collections?.find(({ id }) => id === searchParams.get('collection'))

  function setFilter(name: string, value: string) {
    const params = new URLSearchParams(searchParams)
    if (value) params.set(name, value)
    else params.delete(name)
    setSearchParams(params, { replace: true })
  }

  if (failed) {
    return (
      <p className="alert" role="alert">
        {t('searchFailed')} <button className="text-button" onClick={reload}>{t('retry')}</button>
      </p>
    )
  }
  if (!hits) return <p className="table-message" role="status">{t('searching')}</p>
  if (hits.length === 0) return <p className="table-message" role="status">{t('noResults')}</p>

  const visible = hits.filter(
    ({ documentId, documentName }) =>
      (!type || documentTypeOf(documentName) === type) &&
      (!collection || collection.documentIds.includes(documentId)),
  )
  const groups = groupByDocument(visible)
  const question = new URLSearchParams({ question: query })
  if (collection && canChooseScope) question.set('collection', collection.id)

  return (
    <>
      <div className="filters">
        <select value={type ?? ''} onChange={(event) => setFilter('type', event.target.value)} aria-label={t('type')}>
          <option value="">{t('allTypes')}</option>
          {DOCUMENT_TYPES.map((value) => (
            <option key={value} value={value}>{value.toUpperCase()}</option>
          ))}
        </select>
        {collections && collections.length > 0 && (
          <select
            value={collection?.id ?? ''}
            onChange={(event) => setFilter('collection', event.target.value)}
            aria-label={t('collection')}
          >
            <option value="">{t('allCollections')}</option>
            {collections.map(({ id, name }) => (
              <option key={id} value={id}>{name}</option>
            ))}
          </select>
        )}
        <Link className="button-secondary ask-ai" to={`/?${question}`}>
          <MessageSquare size={16} />
          <span dir="auto">{t('askAbout', { query })}</span>
        </Link>
      </div>
      <p className="search-summary" role="status">
        {groups.length === 0
          ? t('noFilteredResults', { count: String(hits.length) })
          : `${t('resultCount', { passages: String(visible.length), documents: String(groups.length) })} · ${t('closestFirst')}`}
      </p>
      <ol className="search-results">
        {groups.map((group) => (
          <DocumentResults key={group[0].documentId} hits={group} query={query} />
        ))}
      </ol>
    </>
  )
}

/** The document with the best passage comes first. */
function groupByDocument(hits: SearchHit[]): SearchHit[][] {
  const groups = new Map<string, SearchHit[]>()
  for (const hit of hits) groups.set(hit.documentId, [...(groups.get(hit.documentId) ?? []), hit])
  return [...groups.values()]
}

function DocumentResults({ hits, query }: { hits: SearchHit[]; query: string }) {
  const { documentName } = hits[0]
  const type = documentTypeOf(documentName)
  return (
    <li>
      <h2 className="name-cell">
        {type && <TypeBadge type={type} />}
        <bdi className="file-name">{documentName}</bdi>
      </h2>
      <ul>
        {hits.map(({ documentId, location, text }, index) => (
          <li key={index}>
            <Link to={passagePath(documentId, location)}>
              <span className="source-location"><LocationLabel location={location} /></span>
              <div className="search-text" dir="auto">
                <PassageText parts={excerpt(text, query)} whole={text} />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </li>
  )
}
