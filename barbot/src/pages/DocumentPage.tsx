import { ArrowLeft, Download } from 'lucide-react'
import { useCallback } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { StatusPill } from '../components/StatusPill'
import { TypeBadge } from '../components/TypeBadge'
import { useDocuments } from '../documents'
import { formatBytes } from '../format'
import { usePreferences } from '../preferences'

export function DocumentPage() {
  const { t } = usePreferences()
  const { id = '' } = useParams()
  const { documents, failed } = useDocuments()
  const document = documents?.find((candidate) => candidate.id === id)

  return (
    <article className="document">
      <Link className="back-link" to="/documents">
        <ArrowLeft className="flip-rtl" size={16} />
        {t('backToDocuments')}
      </Link>
      {document ? (
        <>
          <div className="document-heading">
            <TypeBadge type={document.type} />
            <h2><bdi>{document.name}</bdi></h2>
            <StatusPill status={document.status} />
            <bdi dir="ltr">{formatBytes(document.sizeBytes)}</bdi>
            <a className="button-secondary" href={api.documentContentUrl(id)} download={document.name}>
              <Download size={16} />
              {t('downloadOriginal')}
            </a>
          </div>
          {document.status === 'ready' ? (
            <DocumentText key={id} id={id} />
          ) : (
            <p className="table-message">{t('notReady')}</p>
          )}
        </>
      ) : (
        <p className="table-message">{t(documents ? 'documentNotFound' : failed ? 'loadFailed' : 'loading')}</p>
      )}
    </article>
  )
}

const loadOnce = () => null

function DocumentText({ id }: { id: string }) {
  const { t } = usePreferences()
  const load = useCallback((signal: AbortSignal) => api.getPassages(id, signal), [id])
  const { data: passages, failed, reload } = useApi(load, loadOnce)

  if (failed) {
    return (
      <p className="alert" role="alert">
        {t('loadFailed')} <button className="text-button" onClick={reload}>{t('retry')}</button>
      </p>
    )
  }
  if (!passages) return <p className="table-message">{t('loading')}</p>
  if (passages.length === 0) return <p className="table-message">{t('noText')}</p>

  return (
    <>
      <p className="document-note">{t('extractedText')}</p>
      {passages.map(({ location, text }, index) => (
        <section key={index} className="passage">
          <h3>
            {t(`location_${location.kind}`)} <bdi>{location.value}</bdi>
          </h3>
          <p dir="auto">{text}</p>
        </section>
      ))}
    </>
  )
}
