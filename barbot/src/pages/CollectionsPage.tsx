import { MessageSquare, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { Collection } from '../api/types'
import { useChats } from '../chats'
import { useCollections } from '../collections'
import { CollectionDialog } from '../components/CollectionDialog'
import { CollectionDot } from '../components/CollectionDot'
import { DeleteDialog } from '../components/DeleteDialog'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'

export function CollectionsPage() {
  const { t } = usePreferences()
  const { collections, failed, remove } = useCollections()
  const { can } = useLogin()
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Collection | null>(null)
  const [deleting, setDeleting] = useState<Collection | null>(null)

  return (
    <div className="documents">
      <div className="documents-heading">
        <p>{t(can('manage') ? 'collectionsIntro' : 'collectionsIntroReadOnly')}</p>
        {can('manage') && (
          <button className="button-primary" onClick={() => setCreating(true)} disabled={!collections}>
            <Plus size={16} />
            {t('newCollection')}
          </button>
        )}
      </div>

      {failed && <p className="alert" role="alert">{t('collectionsUnavailable')}</p>}

      {!collections ? (
        !failed && <p className="table-message">{t('loading')}</p>
      ) : collections.length === 0 ? (
        <p className="table-message">{t(can('manage') ? 'noCollections' : 'noCollectionsReadOnly')}</p>
      ) : (
        <ul className="collection-cards">
          {collections.map((collection) => (
            <CollectionCard
              key={collection.id}
              collection={collection}
              onEdit={() => setEditing(collection)}
              onDelete={() => setDeleting(collection)}
            />
          ))}
        </ul>
      )}

      {creating && <CollectionDialog onClose={() => setCreating(false)} />}
      {editing && <CollectionDialog collection={editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <DeleteDialog
          title={t('deleteCollectionTitle')}
          name={deleting.name}
          explanation={t('deleteCollectionExplanation')}
          confirmLabel={t('delete')}
          onConfirm={() => remove(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  )
}

interface CardProps {
  collection: Collection
  onEdit: () => void
  onDelete: () => void
}

function CollectionCard({ collection, onEdit, onDelete }: CardProps) {
  const { t } = usePreferences()
  const { canChooseScope } = useChats()
  const { can } = useLogin()
  const { id, name, description, documentIds } = collection
  const count = documentIds.length

  return (
    <li>
      <h2>
        <CollectionDot id={id} />
        <bdi>{name}</bdi>
      </h2>
      {description && <p><bdi>{description}</bdi></p>}
      <small>{count === 1 ? t('oneDocument') : t('documentCount', { count: String(count) })}</small>
      <div className="collection-actions">
        <Link
          className="button-secondary"
          to={`/documents?collection=${encodeURIComponent(id)}`}
          aria-label={t('showDocumentsOf', { name })}
        >
          {t('showDocuments')}
        </Link>
        {canChooseScope && (
          <Link
            className="icon-button"
            to={`/?collection=${encodeURIComponent(id)}`}
            aria-label={t('chatWith', { name })}
            title={t('chatWithCollection')}
          >
            <MessageSquare size={16} />
          </Link>
        )}
        {can('manage') && (
          <>
            <button className="icon-button" onClick={onEdit} aria-label={t('editCollectionNamed', { name })} title={t('editCollection')}>
              <Pencil size={16} />
            </button>
            <button className="icon-button" onClick={onDelete} aria-label={t('deleteCollection', { name })} title={t('delete')}>
              <Trash2 size={16} />
            </button>
          </>
        )}
      </div>
    </li>
  )
}
