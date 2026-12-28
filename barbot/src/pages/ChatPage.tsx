import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { isAnswering, useChats } from '../chats'
import type { Rating } from '../api/types'
import { ChatMessage } from '../components/ChatMessage'
import { Composer } from '../components/Composer'
import { Logo } from '../components/Logo'
import { SourcePanel } from '../components/SourcePanel'
import { usePreferences } from '../preferences'
import { ALL_DOCUMENTS, isBlocked, useResolveScope, type Scope } from '../scope'

export function ChatPage() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const collectionId = searchParams.get('collection')
  const draft = searchParams.get('question') ?? ''
  // The key resets the draft, scope, scroll position and open source when the chat changes.
  return <ChatView key={id ?? `new ${searchParams}`} id={id ?? null} collectionId={collectionId} draft={draft} />
}

interface ChatViewProps {
  id: string | null
  /** A new chat starts with this collection as its scope. */
  collectionId: string | null
  /** A question that the user started on another screen. */
  draft: string
}

function ChatView({ id, collectionId, draft }: ChatViewProps) {
  const { t } = usePreferences()
  const navigate = useNavigate()
  const { chats, ask, answerAgain, setScope, rate, canChooseScope, stop } = useChats()
  const chat = chats.find((item) => item.id === id)
  const messages = chat?.messages
  const answering = isAnswering(chat)

  const [newScope, setNewScope] = useState<Scope>(
    collectionId ? { kind: 'collection', id: collectionId } : ALL_DOCUMENTS,
  )
  const resolve = useResolveScope()
  const scope = resolve(canChooseScope ? (chat?.scope ?? newScope) : ALL_DOCUMENTS)

  const [source, setSource] = useState<{ messageIndex: number; number: number } | null>(null)
  const sourceMessage = source && messages?.[source.messageIndex]
  const citations = sourceMessage?.role === 'assistant' ? sourceMessage.citations : []

  const scroller = useRef<HTMLDivElement>(null)
  const followAnswer = useRef(true)
  useLayoutEffect(() => {
    if (followAnswer.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [messages])

  const onCite = useCallback((messageIndex: number, number: number) => setSource({ messageIndex, number }), [])
  const onRate = useCallback(
    async (messageIndex: number, rating: Rating | null) => {
      if (id) await rate(id, messageIndex, rating)
    },
    [id, rate],
  )
  const closeSource = useCallback(() => setSource(null), [])
  const latestScope = useRef(scope)
  useLayoutEffect(() => {
    latestScope.current = scope
  })
  const onAnswerAgain = useCallback(() => {
    if (!id) return
    setSource(null)
    followAnswer.current = true
    answerAgain(id, latestScope.current)
  }, [answerAgain, id])

  function onSend(question: string) {
    followAnswer.current = true
    const chatId = ask(id, question, scope)
    if (chatId !== id) navigate(`/chat/${chatId}`)
  }

  // Chats are kept in memory, so an old address stops working after a page reload.
  if (id && !chat) return <Navigate to="/" replace />

  return (
    <div className="chat">
      <div className="chat-main">
        <div
          ref={scroller}
          className="chat-scroll"
          onScroll={({ currentTarget: element }) => {
            followAnswer.current = element.scrollHeight - element.scrollTop - element.clientHeight < 60
          }}
        >
          {messages ? (
            <div className="messages">
              {messages.map((message, index) => (
                <ChatMessage
                  key={index}
                  message={message}
                  index={index}
                  canAnswerAgain={index === messages.length - 1 && !isBlocked(scope)}
                  activeNumber={source?.messageIndex === index ? source.number : null}
                  onCite={onCite}
                  onRate={onRate}
                  onAnswerAgain={onAnswerAgain}
                />
              ))}
            </div>
          ) : (
            <div className="centered">
              <Logo large />
              <h2>{t('chatTitle')}</h2>
              <p>{t('chatSubtitle')}</p>
            </div>
          )}
        </div>
        <p className="visually-hidden" role="status">
          {messages && t(answering ? 'answering' : 'answerFinished')}
        </p>
        <Composer
          draft={draft}
          answering={answering}
          scope={scope}
          onScopeChange={canChooseScope ? (next) => (id ? setScope(id, next) : setNewScope(next)) : undefined}
          onSend={onSend}
          onStop={() => id && stop(id)}
        />
      </div>
      {source && citations.length > 0 && (
        <SourcePanel
          citations={citations}
          number={source.number}
          onSelect={(number) => setSource({ ...source, number })}
          onClose={closeSource}
        />
      )}
    </div>
  )
}
