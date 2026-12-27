import { ArrowUp, Square } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDocuments } from '../documents'
import { usePreferences } from '../preferences'

interface Props {
  answering: boolean
  onSend: (question: string) => void
  onStop: () => void
}

export function Composer({ answering, onSend, onStop }: Props) {
  const { t } = usePreferences()
  const { documents } = useDocuments()
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const readyCount = documents?.filter(({ status }) => status === 'ready').length

  useLayoutEffect(() => {
    const element = input.current!
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [text])

  function send() {
    const question = text.trim()
    if (!question || answering) return
    setText('')
    onSend(question)
  }

  return (
    <div className="composer-area">
      <p className="scope">
        {readyCount === 0 ? (
          <>
            {t('nothingToSearch')} <Link to="/documents">{t('uploadFiles')}</Link>
          </>
        ) : (
          readyCount !== undefined && t('searchScope', { count: String(readyCount) })
        )}
      </p>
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
          <button key="send" type="submit" className="send-button" disabled={!text.trim()} aria-label={t('send')} title={t('send')}>
            <ArrowUp size={18} />
          </button>
        )}
      </form>
      <p className="disclaimer">{t('checkSources')}</p>
    </div>
  )
}
