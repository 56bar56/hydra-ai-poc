import { Download, Layers, RotateCw, Trash2, Upload as UploadIcon } from 'lucide-react'
import { useRef, useState, type DragEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { DOCUMENT_TYPES, type DocumentType, type KnowledgeDocument } from '../api/types'
import { useCollections } from '../collections'
import { CollectionPicker } from '../components/CollectionPicker'
import { CollectionTags } from '../components/CollectionTags'
import { DeleteDialog } from '../components/DeleteDialog'
import { DocumentWarnings } from '../components/DocumentWarnings'
import { ReplaceButton } from '../components/ReplaceButton'
import { ReplacementNote } from '../components/ReplacementNote'
import { StatusPill } from '../components/StatusPill'
import { TypeBadge } from '../components/TypeBadge'
import { UploadList } from '../components/UploadList'
import { VersionTag } from '../components/VersionTag'
import { isBusy, useDocuments } from '../documents'
import { formatBytes } from '../format'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'
import { useDownload } from '../useDownload'

type StatusFilter = 'all' | 'ready' | 'processing' | 'failed'

const matchesStatus = (document: KnowledgeDocument, filter: StatusFilter) =>
  filter === 'all' || (filter === 'processing' ? isBusy(document) : document.status === filter)

export function DocumentsPage() {
  const { t } = usePreferences()
  const { documents, failed, uploads, upload, retry, remove } = useDocuments()
  const { collections } = useCollections()
  const { can } = useLogin()
  const mayEdit = can('documents')
  const mayGroup = can('manage')
  const [searchParams, setSearchParams] = useSearchParams()
  const collectionId = searchParams.get('collection')
  const collection = collections?.find(({ id }) => id === collectionId)
  // New files go into the open collection, also while the list of collections is still loading.
  const uploadTo = !mayGroup ? null : collections ? collection?.id : collectionId
  const [name, setName] = useState('')
  const [type, setType] = useState<DocumentType | 'all'>('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [dragging, setDragging] = useState(false)
  const [deleting, setDeleting] = useState<KnowledgeDocument | null>(null)
  const [grouping, setGrouping] = useState<KnowledgeDocument | null>(null)
  const [retryFailed, setRetryFailed] = useState(false)
  const { download, error: downloadError } = useDownload()
  const fileInput = useRef<HTMLInputElement>(null)

  const visible = documents?.filter(
    (document) =>
      document.name.toLowerCase().includes(name.trim().toLowerCase()) &&
      (type === 'all' || document.type === type) &&
      (!collection || collection.documentIds.includes(document.id)) &&
      matchesStatus(document, status),
  )
  const count = (filter: StatusFilter) =>
    String(documents?.filter((document) => matchesStatus(document, filter)).length ?? 0)

  function onDragOver(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault() // also when it is refused, or the browser would open the file and close the app
    if (mayEdit) setDragging(true)
    else event.dataTransfer.dropEffect = 'none'
  }

  function onDragLeave(event: DragEvent) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
  }

  function onDrop(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    setDragging(false)
    if (mayEdit) upload([...event.dataTransfer.files], uploadTo)
  }

  async function onRetry(id: string) {
    setRetryFailed(false)
    try {
      await retry(id)
    } catch {
      setRetryFailed(true)
    }
  }

  return (
    <div className="documents" onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      <div className="documents-heading">
        <p>{t(mayEdit ? 'documentsIntro' : 'documentsIntroReadOnly')}</p>
        {mayEdit && (
          <button className="button-primary" onClick={() => fileInput.current?.click()}>
            <UploadIcon size={16} />
            {t('uploadFiles')}
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          aria-label={t('uploadFiles')}
          accept={DOCUMENT_TYPES.map((extension) => `.${extension}`).join(',')}
          onChange={(event) => {
            upload([...(event.target.files ?? [])], uploadTo)
            event.target.value = ''
          }}
        />
      </div>

      {mayEdit && (
        <div className={dragging ? 'drop-zone dragging' : 'drop-zone'}>
          <span>{collection && mayGroup ? t('dropHintCollection', { name: collection.name }) : t('dropHint')}</span>
          <small>{t('uploadLimits')}</small>
        </div>
      )}

      <UploadList uploads={uploads} />

      {failed && <p className="alert" role="alert">{t('loadFailed')}</p>}
      {retryFailed && <p className="alert" role="alert">{t('actionFailed')}</p>}
      {downloadError && <p className="alert" role="alert">{t(downloadError)}</p>}

      {!documents ? (
        !failed && <p className="table-message">{t('loading')}</p>
      ) : documents.length === 0 ? (
        <p className="table-message">{t(mayEdit ? 'noDocuments' : 'noDocumentsReadOnly')}</p>
      ) : (
        <>
          <div className="filters">
            <input
              type="search"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('filterByName')}
              aria-label={t('filterByName')}
            />
            <select value={type} onChange={(event) => setType(event.target.value as typeof type)} aria-label={t('type')}>
              <option value="all">{t('allTypes')}</option>
              {DOCUMENT_TYPES.map((value) => (
                <option key={value} value={value}>
                  {value.toUpperCase()}
                </option>
              ))}
            </select>
            <select value={status} onChange={(event) => setStatus(event.target.value as StatusFilter)} aria-label={t('status')}>
              <option value="all">{t('allStatuses')}</option>
              <option value="ready">{t('status_ready')}</option>
              <option value="processing">{t('status_processing')}</option>
              <option value="failed">{t('status_failed')}</option>
            </select>
            {collections && collections.length > 0 && (
              <select
                value={collection?.id ?? ''}
                onChange={({ target }) => setSearchParams(target.value ? { collection: target.value } : {}, { replace: true })}
                aria-label={t('collection')}
              >
                <option value="">{t('allCollections')}</option>
                {collections.map(({ id, name }) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </select>
            )}
            <span className="summary" role="status">
              {t('documentsSummary', {
                ready: count('ready'),
                processing: count('processing'),
                failed: count('failed'),
              })}
            </span>
          </div>

          {visible!.length === 0 ? (
            <p className="table-message">{t(collection?.documentIds.length !== 0 ? 'noMatches' : mayGroup ? 'emptyCollection' : 'emptyCollectionReadOnly')}</p>
          ) : (
            <table className="documents-table">
              <thead>
                <tr>
                  <th>{t('name')}</th>
                  <th>{t('status')}</th>
                  <th className="wide-only">{t('size')}</th>
                  <th className="wide-only">{t('uploaded')}</th>
                  <th><span className="visually-hidden">{t('actions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {visible!.map((document) => (
                  <DocumentRow
                    key={document.id}
                    document={document}
                    onRetry={() => void onRetry(document.id)}
                    onDownload={() => void download(document)}
                    onDelete={() => setDeleting(document)}
                    onGroup={collections && mayGroup ? () => setGrouping(document) : undefined}
                  />
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {deleting && (
        <DeleteDialog
          title={t('removeTitle')}
          name={deleting.name}
          explanation={t('removeExplanation')}
          confirmLabel={t('remove')}
          onConfirm={() => remove(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      )}
      {grouping && <CollectionPicker document={grouping} onClose={() => setGrouping(null)} />}
    </div>
  )
}

interface RowProps {
  document: KnowledgeDocument
  onRetry: () => void
  onDownload: () => void
  onDelete: () => void
  /** Missing when collections are not available, or the role does not allow it. */
  onGroup?: () => void
}

function DocumentRow({ document, onRetry, onDownload, onDelete, onGroup }: RowProps) {
  const { t, language } = usePreferences()
  const { can } = useLogin()
  const { id, name, type, status, error, sizeBytes, uploadedAt, versionUploadedAt } = document

  return (
    <tr>
      <td>
        <div className="name-cell">
          <TypeBadge type={type} />
          {status === 'ready' ? (
            <Link className="file-name" to={`/documents/${encodeURIComponent(id)}`}><bdi>{name}</bdi></Link>
          ) : (
            <bdi className="file-name">{name}</bdi>
          )}
          <VersionTag document={document} />
        </div>
        <CollectionTags documentId={id} />
      </td>
      <td>
        <StatusPill status={status} />
        {status === 'failed' && <div className="error-text">{t(`error_${error ?? 'internal'}`)}</div>}
        <DocumentWarnings document={document} />
        <ReplacementNote document={document} />
      </td>
      <td className="wide-only"><bdi dir="ltr">{formatBytes(sizeBytes)}</bdi></td>
      <td className="wide-only">
        {new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(versionUploadedAt ?? uploadedAt))}
      </td>
      <td>
        <div className="row-actions">
          {status === 'failed' && can('documents') && (
            <button className="icon-button" onClick={onRetry} aria-label={t('retryFile', { name })} title={t('retry')}>
              <RotateCw size={16} />
            </button>
          )}
          {onGroup && (
            <button className="icon-button" onClick={onGroup} aria-label={t('chooseCollectionsOf', { name })} title={t('chooseCollections')}>
              <Layers size={16} />
            </button>
          )}
          <ReplaceButton document={document} />
          <a
            className="icon-button"
            href={api.documentContentUrl(id)}
            download={name}
            onClick={(event) => {
              event.preventDefault()
              onDownload()
            }}
            aria-label={t('downloadFile', { name })}
            title={t('download')}
          >
            <Download size={16} />
          </a>
          {can('documents') && (
            <button className="icon-button" onClick={onDelete} aria-label={t('removeFile', { name })} title={t('remove')}>
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </td>
    </tr>
  )
}
