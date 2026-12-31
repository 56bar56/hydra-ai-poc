import { ArrowLeft, Download, Layers } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { useCollections } from '../collections'
import { CollectionPicker } from '../components/CollectionPicker'
import { CollectionTags } from '../components/CollectionTags'
import { DocumentWarnings } from '../components/DocumentWarnings'
import { LocationLabel } from '../components/LocationLabel'
import { PassageText } from '../components/PassageText'
import { ReplaceButton } from '../components/ReplaceButton'
import { ReplacementNote } from '../components/ReplacementNote'
import { StatusPill } from '../components/StatusPill'
import { TypeBadge } from '../components/TypeBadge'
import { UploadList } from '../components/UploadList'
import { VersionTag } from '../components/VersionTag'
import { useDocuments } from '../documents'
import { formatBytes } from '../format'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'
import { useDownload } from '../useDownload'

export function DocumentPage() {
  const { t, language } = usePreferences()
  const { id = '' } = useParams()
  const { documents, failed, uploads } = useDocuments()
  const { collections } = useCollections()
  const { can } = useLogin()
  const [grouping, setGrouping] = useState(false)
  const { download, error: downloadError } = useDownload()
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
            <VersionTag document={document} />
            <StatusPill status={document.status} />
            <bdi dir="ltr">{formatBytes(document.sizeBytes)}</bdi>
            <span>
              {new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(
                new Date(document.versionUploadedAt ?? document.uploadedAt),
              )}
            </span>
            <a
              className="button-secondary"
              href={api.documentContentUrl(id)}
              download={document.name}
              onClick={(event) => {
                event.preventDefault()
                void download(document)
              }}
            >
              <Download size={16} />
              {t('downloadOriginal')}
            </a>
          </div>
          {downloadError && <p className="alert" role="alert">{t(downloadError)}</p>}
          <div className="document-collections">
            {collections && (
              <>
                <CollectionTags documentId={id} />
                {can('manage') && (
                  <button className="small-button" onClick={() => setGrouping(true)}>
                    <Layers size={15} />
                    {t('chooseCollections')}
                  </button>
                )}
              </>
            )}
            <ReplaceButton document={document} withLabel />
          </div>
          <ReplacementNote document={document} />
          <DocumentWarnings document={document} withHint />
          <UploadList uploads={uploads.filter(({ replaces }) => replaces?.id === id)} />
          {grouping && <CollectionPicker document={document} onClose={() => setGrouping(false)} />}
          {document.status === 'ready' ? (
            <DocumentText key={`${id} ${document.version}`} id={id} />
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
  const [searchParams] = useSearchParams()
  const target = searchParams.get('location')
  const targetIndex = passages?.findIndex(({ location }) => `${location.kind}:${location.value}` === target)
  const targetElement = useRef<HTMLElement>(null)

  useEffect(() => {
    // Newer browsers return a promise here, and an effect must not return one.
    void targetElement.current?.scrollIntoView?.({ block: 'center' })
  }, [targetIndex])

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
        <section
          key={index}
          ref={index === targetIndex ? targetElement : undefined}
          className={index === targetIndex ? 'passage passage-target' : 'passage'}
        >
          <h3>
            <LocationLabel location={location} />
          </h3>
          <div className="passage-text" dir="auto"><PassageText parts={text} /></div>
        </section>
      ))}
    </>
  )
}
