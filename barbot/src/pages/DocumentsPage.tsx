import { Download, Layers, RotateCw, Trash2, Upload as UploadIcon, X } from 'lucide-react'
import { useRef, useState, type DragEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { DOCUMENT_TYPES, documentTypeOf, type DocumentType, type KnowledgeDocument } from '../api/types'
import { useCollections } from '../collections'
import { CollectionPicker } from '../components/CollectionPicker'
import { CollectionTags } from '../components/CollectionTags'
import { DeleteDialog } from '../components/DeleteDialog'
import { StatusPill } from '../components/StatusPill'
import { TypeBadge } from '../components/TypeBadge'
import { isBusy, useDocuments, type Upload } from '../documents'
import { formatBytes } from '../format'
import { usePreferences } from '../preferences'

type StatusFilter = 'all' | 'ready' | 'processing' | 'failed'

const matchesStatus = (document: KnowledgeDocument, filter: StatusFilter) =>
  filter === 'all' || (filter === 'processing' ? isBusy(document) : document.status === filter)

export function DocumentsPage() {
  const { t } = usePreferences()
  const { documents, failed, uploads, upload, retry, remove } = useDocuments()
  const { collections } = useCollections()
  const [searchParams, setSearchParams] = useSearchParams()
  const collection = collections?.find(({ id }) => id === searchParams.get('collection'))
  const [name, setName] = useState('')
  const [type, setType] = useState<DocumentType | 'all'>('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [dragging, setDragging] = useState(false)
  const [deleting, setDeleting] = useState<KnowledgeDocument | null>(null)
  const [grouping, setGrouping] = useState<KnowledgeDocument | null>(null)
  const [retryFailed, setRetryFailed] = useState(false)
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
    event.preventDefault()
    setDragging(true)
  }

  function onDragLeave(event: DragEvent) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
  }

  function onDrop(event: DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    setDragging(false)
    upload([...event.dataTransfer.files])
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
        <p>{t('documentsIntro')}</p>
        <button className="button-primary" onClick={() => fileInput.current?.click()}>
          <UploadIcon size={16} />
          {t('uploadFiles')}
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          aria-label={t('uploadFiles')}
          accept={DOCUMENT_TYPES.map((extension) => `.${extension}`).join(',')}
          onChange={(event) => {
            upload([...(event.target.files ?? [])])
            event.target.value = ''
          }}
        />
      </div>

      <div className={dragging ? 'drop-zone dragging' : 'drop-zone'}>
        <span>{t('dropHint')}</span>
        <small>{t('uploadLimits')}</small>
      </div>

      {uploads.length > 0 && (
        <ul className="uploads" aria-label={t('uploads')}>
          {uploads.map((item) => (
            <UploadRow key={item.key} item={item} />
          ))}
        </ul>
      )}

      {failed && <p className="alert" role="alert">{t('loadFailed')}</p>}
      {retryFailed && <p className="alert" role="alert">{t('actionFailed')}</p>}

      {!documents ? (
        !failed && <p className="table-message">{t('loading')}</p>
      ) : documents.length === 0 ? (
        <p className="table-message">{t('noDocuments')}</p>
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
            <p className="table-message">{t('noMatches')}</p>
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
                    onDelete={() => setDeleting(document)}
                    onGroup={collections ? () => setGrouping(document) : undefined}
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

function UploadRow({ item }: { item: Upload }) {
  const { t } = usePreferences()
  const { retryUpload, dismissUpload } = useDocuments()
  const type = documentTypeOf(item.file.name)
  const percent = `${Math.round(item.progress * 100)}%`

  return (
    <li>
      {type && <TypeBadge type={type} />}
      <bdi className="file-name">{item.file.name}</bdi>
      {item.error ? (
        <>
          <span className="error-text" role="alert">{t(`error_${item.error}`)}</span>
          {item.error === 'upload_failed' && (
            <button className="text-button" onClick={() => retryUpload(item.key)}>{t('retry')}</button>
          )}
          <button
            className="icon-button"
            onClick={() => dismissUpload(item.key)}
            aria-label={t('dismissFile', { name: item.file.name })}
            title={t('dismiss')}
          >
            <X size={16} />
          </button>
        </>
      ) : (
        <>
          <progress value={item.progress} max={1} aria-label={item.file.name} />
          <span className="mono upload-percent">{percent}</span>
        </>
      )}
    </li>
  )
}

interface RowProps {
  document: KnowledgeDocument
  onRetry: () => void
  onDelete: () => void
  /** Missing when collections are not available. */
  onGroup?: () => void
}

function DocumentRow({ document, onRetry, onDelete, onGroup }: RowProps) {
  const { t, language } = usePreferences()
  const { id, name, type, status, error, sizeBytes, uploadedAt } = document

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
        </div>
        <CollectionTags documentId={id} />
      </td>
      <td>
        <StatusPill status={status} />
        {status === 'failed' && <div className="error-text">{t(`error_${error ?? 'internal'}`)}</div>}
      </td>
      <td className="wide-only"><bdi dir="ltr">{formatBytes(sizeBytes)}</bdi></td>
      <td className="wide-only">
        {new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(uploadedAt))}
      </td>
      <td>
        <div className="row-actions">
          {status === 'failed' && (
            <button className="icon-button" onClick={onRetry} aria-label={t('retryFile', { name })} title={t('retry')}>
              <RotateCw size={16} />
            </button>
          )}
          {onGroup && (
            <button className="icon-button" onClick={onGroup} aria-label={t('chooseCollectionsOf', { name })} title={t('chooseCollections')}>
              <Layers size={16} />
            </button>
          )}
          <a className="icon-button" href={api.documentContentUrl(id)} download={name} aria-label={t('downloadFile', { name })} title={t('download')}>
            <Download size={16} />
          </a>
          <button className="icon-button" onClick={onDelete} aria-label={t('removeFile', { name })} title={t('remove')}>
            <Trash2 size={16} />
          </button>
        </div>
      </td>
    </tr>
  )
}
