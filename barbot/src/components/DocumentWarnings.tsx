import { TriangleAlert } from 'lucide-react'
import type { DocumentWarning, KnowledgeDocument } from '../api/types'
import { shortenPlaces } from '../places'
import { usePreferences } from '../preferences'

interface Props {
  document: KnowledgeDocument
  /** Also explains what a warning about pictures means. */
  withHint?: boolean
}

/** What was not read in a document. It can still be used, so this is not an error. */
export function DocumentWarnings({ document: { status, warnings }, withHint }: Props) {
  const { t } = usePreferences()
  if (status !== 'ready' || !warnings?.length) return null
  const isAboutPictures = warnings.some(({ code }) => code === 'unread_pictures' || code === 'no_text')
  return (
    <div className="document-warnings">
      {warnings.map((warning) => (
        <p key={warning.code + warning.message}>
          <TriangleAlert size={14} aria-hidden="true" />
          <Warning {...warning} />
        </p>
      ))}
      {withHint && isAboutPictures && <small>{t('warningsHint')}</small>}
    </div>
  )
}

function Warning({ code, message, count, locations }: DocumentWarning) {
  const { t } = usePreferences()
  if (code === 'other') return <span dir="ltr">{message}</span>
  const { text, more } = shortenPlaces(locations)
  const kind = locations[0]?.kind
  return (
    <span>
      {t(`warning_${code}`, { count: String(count) })}
      {kind && (
        <>
          {' · '}
          {t(`${locations.length === 1 ? 'location' : 'places'}_${kind}`)}{' '}
          <bdi dir={kind === 'section' ? undefined : 'ltr'}>{text}</bdi>
          {more > 0 && <> {t('morePlaces', { count: String(more) })}</>}
        </>
      )}
    </span>
  )
}
