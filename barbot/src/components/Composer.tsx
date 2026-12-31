import { ArrowUp, Square } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { usePreferences } from '../preferences'
import { isBlocked, type ResolvedScope, type Scope } from '../scope'
import { ScopeMenu } from './ScopeMenu'

interface Props {
  /** Text to start with, for the user to change and send. */
  draft: string
  answering: boolean
  scope: ResolvedScope
  /** Missing when the server cannot limit an answer to some documents. */
  onScopeChange?: (scope: Scope) => void
  onSend: (question: string) => void
  onStop: () => void
}

export function Composer({ draft, answering, scope, onScopeChange, onSend, onStop }: Props) {
  const { t } = usePreferences()
  const [text, setText] = useState(draft)
  const input = useRef<HTMLTextAreaElement>(null)
  const { readyCount } = scope
  const blocked = isBlocked(scope)

  useLayoutEffect(() => {
    const element = input.current!
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [text])

  function send() {
    const question = text.trim()
    if (!question || answering || blocked) return
    setText('')
    onSend(question)
  }

  return (
    <div className="composer-area">
      <div className="scope">
        {onScopeChange && <ScopeMenu scope={scope} onChange={onScopeChange} />}
        <span role="status">
          {readyCount !== 0 ? (
            readyCount !== undefined && t('searchScope', { count: String(readyCount) })
          ) : blocked ? (
            <span className="caution">{t('scopeEmpty')}</span>
          ) : (
            <>
              {t('nothingToSearch')} <Link to="/documents">{t('uploadFiles')}</Link>
            </>
          )}
        </span>
      </div>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <textarea
          ref={input}
          rows={1}
          dir={text ? 'auto' : undefined}
          autoFocus
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            send()
          }}
          placeholder={t('askPlaceholder')}
          aria-label={t('askPlaceholder')}
        />
        {answering ? (
          <button key="stop" type="button" className="send-button" onClick={onStop} aria-label={t('stop')} title={t('stop')}>
            <Square size={14} fill="currentColor" />
          </button>
        ) : (
          <button key="send" type="submit" className="send-button" disabled={!text.trim() || blocked} aria-label={t('send')} title={t('send')}>
            <ArrowUp size={18} />
          </button>
        )}
      </form>
      <p className="disclaimer">{t('checkSources')}</p>
    </div>
  )
}
