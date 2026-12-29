import { Check, Copy, RotateCw } from 'lucide-react'
import { memo, useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { documentTypeOf, type Rating } from '../api/types'
import type { AssistantMessage, Message } from '../chats'
import { useLogin } from '../login'
import { usePreferences } from '../preferences'
import { AnswerFeedback } from './AnswerFeedback'
import { AnswerText } from './AnswerText'
import { LocationLabel } from './LocationLabel'
import { Logo } from './Logo'
import { TypeBadge } from './TypeBadge'
import { Working } from './Working'

interface Props {
  message: Message
  index: number
  canAnswerAgain: boolean
  activeNumber: number | null
  onCite: (messageIndex: number, number: number) => void
  onAnswerAgain: () => void
  onRate: (messageIndex: number, rating: Rating | null) => Promise<void>
}

export const ChatMessage = memo(function ChatMessage({ message, index, ...rest }: Props) {
  const { t } = usePreferences()
  const { onCite, onRate } = rest
  const cite = useCallback((number: number) => onCite(index, number), [index, onCite])
  const rate = useCallback((rating: Rating | null) => onRate(index, rating), [index, onRate])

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
  return <Answer {...rest} answer={message} onCite={cite} onRate={rate} />
})

interface AnswerProps extends Pick<Props, 'canAnswerAgain' | 'activeNumber' | 'onAnswerAgain'> {
  answer: AssistantMessage
  onCite: (number: number) => void
  onRate: (rating: Rating | null) => Promise<void>
}

function Answer({ answer, canAnswerAgain, activeNumber, onCite, onAnswerAgain, onRate }: AnswerProps) {
  const { t, language } = usePreferences()
  const { can } = useLogin()
  const { id, content, citations, status, error, found, tokens, rating } = answer
  const finished = status !== 'streaming'

  return (
    <div className="answer">
      {/* Until the first words arrive, Working shows its own moving stars. */}
      {(content || finished) && <Logo working={!finished} />}
      <div className="answer-body">
        {content ? (
          <AnswerText text={content} citations={citations} activeNumber={activeNumber} onCite={onCite} />
        ) : (
          status === 'streaming' && <Working />
        )}

        {status === 'done' && !found && (
          <p className="answer-note">
            {t('answerNotFound')}{' '}
            {can('documents') ? (
              <>{t('notFoundHint')} <Link to="/documents">{t('documents')}</Link></>
            ) : (
              t('notFoundHintReadOnly')
            )}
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
            {status === 'done' && <AnswerFeedback key={id} rating={rating} onRate={onRate} />}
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
