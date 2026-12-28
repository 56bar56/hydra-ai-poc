import { Check, Copy, RotateCw } from 'lucide-react'
import { memo, useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { documentTypeOf } from '../api/types'
import type { AssistantMessage, Message } from '../chats'
import { usePreferences } from '../preferences'
import { AnswerText } from './AnswerText'
import { LocationLabel } from './LocationLabel'
import { Logo } from './Logo'
import { TypeBadge } from './TypeBadge'

interface Props {
  message: Message
  index: number
  canAnswerAgain: boolean
  activeNumber: number | null
  onCite: (messageIndex: number, number: number) => void
  onAnswerAgain: () => void
}

export const ChatMessage = memo(function ChatMessage({ message, index, ...rest }: Props) {
  const { t } = usePreferences()
  const { onCite } = rest
  const cite = useCallback((number: number) => onCite(index, number), [index, onCite])

  if (message.role === 'user') {
    return (
      <div className="question-area">
        <div className="question" dir="auto">
          {message.content}
        </div>
        {message.scope.kind !== 'all' && (
          <small>
            {t('searchedIn')} <bdi>{message.scopeName}</bdi>
          </small>
        )}
      </div>
    )
  }
  return <Answer {...rest} answer={message} onCite={cite} />
})

interface AnswerProps extends Pick<Props, 'canAnswerAgain' | 'activeNumber' | 'onAnswerAgain'> {
  answer: AssistantMessage
  onCite: (number: number) => void
}

function Answer({ answer, canAnswerAgain, activeNumber, onCite, onAnswerAgain }: AnswerProps) {
  const { t, language } = usePreferences()
  const { content, citations, status, error, found, tokens } = answer
  const finished = status !== 'streaming'

  return (
    <div className="answer">
      <Logo />
      <div className="answer-body">
        {content ? (
          <AnswerText text={content} citations={citations} activeNumber={activeNumber} onCite={onCite} />
        ) : (
          status === 'streaming' && <p className="thinking">{t('searchingDocuments')}</p>
        )}

        {status === 'done' && !found && (
          <p className="answer-note">
            {!content && `${t('answerNotFound')} `}
            {t('notFoundHint')} <Link to="/documents">{t('documents')}</Link>
          </p>
        )}
        {status === 'done' && found && citations.length === 0 && <p className="answer-note caution">{t('noSources')}</p>}
        {status === 'stopped' && <p className="answer-note">{t('answerStopped')}</p>}
        {status === 'failed' && (
          <p className="alert" role="alert">
            {t(error === 'model_unavailable' ? 'modelUnavailable' : 'answerFailed')}
          </p>
        )}

        {finished && citations.length > 0 && (
          <ul className="sources" aria-label={t('sources')}>
            {citations.map(({ number, documentName, location }) => {
              const type = documentTypeOf(documentName)
              return (
                <li key={number}>
                  <button aria-pressed={activeNumber === number} onClick={() => onCite(number)}>
                    <span className="source-number">{number}</span>
                    {type && <TypeBadge type={type} />}
                    <bdi className="source-name">{documentName}</bdi>
                    <span className="source-location">
                      <LocationLabel location={location} />
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {finished && (
          <div className="answer-actions">
            {content && <CopyButton text={content} />}
            {canAnswerAgain && (
              <button className="small-button" onClick={onAnswerAgain}>
                <RotateCw size={14} />
                {t(status === 'failed' ? 'retry' : 'answerAgain')}
              </button>
            )}
            {tokens !== null && (
              <span className="answer-tokens">
                {t('tokenCount', { count: new Intl.NumberFormat(language).format(tokens) })}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function CopyButton({ text }: { text: string }) {
  const { t } = usePreferences()
  const [copied, setCopied] = useState(false)
  // Browsers only allow copying on localhost and HTTPS pages.
  if (!navigator.clipboard) return null

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <button className="small-button" onClick={() => void copy()}>
      {copied ? <Check size={14} /> : <Copy size={14} />}
      {t(copied ? 'copied' : 'copy')}
    </button>
  )
}
