import { Link } from 'react-router-dom'
import { useCollections } from '../collections'
import { usePreferences } from '../preferences'
import { CollectionDot } from './CollectionDot'

/** The collections a document is in. Each one opens the documents list for that collection. */
export function CollectionTags({ documentId }: { documentId: string }) {
  const { t } = usePreferences()
  const { collections } = useCollections()
  const own = collections?.filter(({ documentIds }) => documentIds.includes(documentId)) ?? []
  if (own.length === 0) return null

  return (
    <ul className="collection-tags" aria-label={t('collections')}>
      {own.map(({ id, name }) => (
        <li key={id}>
          <Link to={`/documents?collection=${encodeURIComponent(id)}`}>
            <CollectionDot id={id} />
            <bdi>{name}</bdi>
          </Link>
        </li>
      ))}
    </ul>
  )
}
