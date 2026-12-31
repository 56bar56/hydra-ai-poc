import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { documentTypeOf, type Citation } from '../api/types'
import { passagePath } from '../format'
import { usePreferences } from '../preferences'
import { LocationLabel } from './LocationLabel'
import { PassageText } from './PassageText'
import { TypeBadge } from './TypeBadge'

interface Props {
  citations: Citation[]
  number: number
  onSelect: (number: number) => void
  onClose: () => void
}

export function SourcePanel({ citations, number, onSelect, onClose }: Props) {
  const { t } = usePreferences()
  const closeButton = useRef<HTMLButtonElement>(null)
  const index = citations.findIndex((item) => item.number === number)
  const citation = citations[index]

  useEffect(() => {
    const opener = document.activeElement
    closeButton.current?.focus()
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  if (!citation) return null
  const { documentId, documentName, location } = citation
  const type = documentTypeOf(documentName)
  const step = (offset: number) => onSelect(citations[index + offset].number)

  return (
    <aside className="source-panel" aria-label={t('source')}>
      <div className="source-top">
        <h2>{t('sourceOf', { current: String(index + 1), total: String(citations.length) })}</h2>
        <button className="icon-button" onClick={() => step(-1)} disabled={index === 0} aria-label={t('previousSource')} title={t('previousSource')}>
          <ChevronLeft className="flip-rtl" size={17} />
        </button>
        <button className="icon-button" onClick={() => step(1)} disabled={index === citations.length - 1} aria-label={t('nextSource')} title={t('nextSource')}>
          <ChevronRight className="flip-rtl" size={17} />
        </button>
        <button ref={closeButton} className="icon-button" onClick={onClose} aria-label={t('closeSource')} title={t('closeSource')}>
          <X size={17} />
        </button>
      </div>
      <div className="source-document">
        {type && <TypeBadge type={type} />}
        <bdi className="file-name">{documentName}</bdi>
      </div>
      <p className="source-location">
        <LocationLabel location={location} />
      </p>
      <blockquote dir="auto">
        <Passage {...citation} />
      </blockquote>
      <Link className="button-secondary" to={passagePath(documentId, location)}>
        {t('openDocument')}
      </Link>
    </aside>
  )
}

/** The passage with the quoted words marked, or only the quote if it is not in the passage. */
function Passage({ passage, quote }: Citation) {
  const words = quote.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const match = quote.trim() ? new RegExp(words.join('\\s+')).exec(passage) : null
  if (!match) return <PassageText parts={[{ text: quote || passage, isMatch: true }]} />
  return (
    <PassageText
      parts={[
        { text: passage.slice(0, match.index), isMatch: false },
        { text: match[0], isMatch: true },
        { text: passage.slice(match.index + match[0].length), isMatch: false },
      ]}
    />
  )
}
