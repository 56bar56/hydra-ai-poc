import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { isAnswering, useChats } from '../chats'
import { ChatMessage } from '../components/ChatMessage'
import { Composer } from '../components/Composer'
import { Logo } from '../components/Logo'
import { SourcePanel } from '../components/SourcePanel'
import { usePreferences } from '../preferences'

export function ChatPage() {
  const { id } = useParams()
  // The key resets the draft, scroll position and open source when the chat changes.
  return <ChatView key={id ?? 'new'} id={id ?? null} />
}

function ChatView({ id }: { id: string | null }) {
  const { t } = usePreferences()
  const navigate = useNavigate()
  const { chats, ask, answerAgain, stop } = useChats()
  const chat = chats.find((item) => item.id === id)
  const messages = chat?.messages
  const answering = isAnswering(chat)

  const [source, setSource] = useState<{ messageIndex: number; number: number } | null>(null)
  const sourceMessage = source && messages?.[source.messageIndex]
  const citations = sourceMessage?.role === 'assistant' ? sourceMessage.citations : []

  const scroller = useRef<HTMLDivElement>(null)
  const followAnswer = useRef(true)
  useLayoutEffect(() => {
    if (followAnswer.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [messages])

  const onCite = useCallback((messageIndex: number, number: number) => setSource({ messageIndex, number }), [])
  const closeSource = useCallback(() => setSource(null), [])
  const onAnswerAgain = useCallback(() => {
    if (!id) return
    setSource(null)
    followAnswer.current = true
    answerAgain(id)
  }, [answerAgain, id])

  function onSend(question: string) {
    followAnswer.current = true
    const chatId = ask(id, question)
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
                  isLast={index === messages.length - 1}
                  activeNumber={source?.messageIndex === index ? source.number : null}
                  onCite={onCite}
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
        <Composer answering={answering} onSend={onSend} onStop={() => id && stop(id)} />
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
