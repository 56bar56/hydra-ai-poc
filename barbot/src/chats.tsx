import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from './api/client'
import type { ChatErrorCode, ChatTurn, Citation } from './api/types'

export interface UserMessage {
  role: 'user'
  content: string
}

export interface AssistantMessage {
  role: 'assistant'
  content: string
  citations: Citation[]
  status: 'streaming' | 'done' | 'stopped' | 'failed'
  error: ChatErrorCode | null
  /** False when the documents do not contain the answer. */
  found: boolean
  tokens: number | null
}

export type Message = UserMessage | AssistantMessage

export interface Chat {
  id: string
  title: string
  messages: Message[]
}

interface Chats {
  chats: Chat[]
  /** Asks a question, in a new chat when `chatId` is null. Returns the chat's id. */
  ask: (chatId: string | null, question: string) => string
  /** Replaces the last answer with a new one. */
  answerAgain: (chatId: string) => void
  stop: (chatId: string) => void
}

const ChatsContext = createContext<Chats | null>(null)

const newAnswer = (): AssistantMessage => ({
  role: 'assistant',
  content: '',
  citations: [],
  status: 'streaming',
  error: null,
  found: true,
  tokens: null,
})

export const isAnswering = (chat: Chat | undefined) => {
  const last = chat?.messages.at(-1)
  return last?.role === 'assistant' && last.status === 'streaming'
}

/**
 * What the model sees: earlier questions that got an answer, then the current question.
 * Unanswered ones are left out because many models need user and assistant turns to alternate.
 */
export function toTurns(messages: Message[]): ChatTurn[] {
  const turns: ChatTurn[] = []
  messages.forEach((message, index) => {
    if (message.role !== 'user') return
    const answer = messages[index + 1]
    const isCurrent = !messages.slice(index + 1).some(({ role }) => role === 'user')
    if (isCurrent) {
      turns.push({ role: 'user', content: message.content })
    } else if (answer?.role === 'assistant' && answer.content) {
      turns.push({ role: 'user', content: message.content }, { role: 'assistant', content: answer.content })
    }
  })
  return turns
}

/** Holds the chats, so an answer keeps arriving when the user changes screens. Chats are not saved. */
export function ChatsProvider({ children }: { children: ReactNode }) {
  const [chats, setChats] = useState<Chat[]>([])
  const latest = useRef(chats)
  const running = useRef(new Map<string, AbortController>())
  const nextId = useRef(1)

  const change = useCallback((next: Chat[]) => {
    latest.current = next
    setChats(next)
  }, [])

  const answer = useCallback(
    async (chatId: string, messages: Message[]) => {
      const controller = new AbortController()
      running.current.set(chatId, controller)

      const patch = (update: (answer: AssistantMessage) => Partial<AssistantMessage>) =>
        change(
          latest.current.map((chat) => {
            const last = chat.messages.at(-1)
            if (chat.id !== chatId || last?.role !== 'assistant') return chat
            return { ...chat, messages: [...chat.messages.slice(0, -1), { ...last, ...update(last) }] }
          }),
        )

      try {
        await api.chat(
          toTurns(messages),
          (event) => {
            if (event.type === 'delta') patch(({ content }) => ({ content: content + event.text }))
            else if (event.type === 'citation') patch(({ citations }) => ({ citations: [...citations, event] }))
            else if (event.type === 'error') patch(() => ({ status: 'failed', error: event.code }))
            else patch(() => ({ status: 'done', found: event.found, tokens: event.inputTokens + event.outputTokens }))
          },
          controller.signal,
        )
      } catch {
        if (!controller.signal.aborted) patch(() => ({ status: 'failed', error: 'internal' }))
      } finally {
        if (controller.signal.aborted) patch(() => ({ status: 'stopped' }))
        running.current.delete(chatId)
      }
    },
    [change],
  )

  const ask = useCallback(
    (chatId: string | null, question: string) => {
      const existing = latest.current.find(({ id }) => id === chatId)
      if (existing && running.current.has(existing.id)) return existing.id

      const chat = existing ?? { id: String(nextId.current++), title: question, messages: [] }
      const messages: Message[] = [...chat.messages, { role: 'user', content: question }]
      change([
        { ...chat, messages: [...messages, newAnswer()] },
        ...latest.current.filter(({ id }) => id !== chat.id),
      ])
      void answer(chat.id, messages)
      return chat.id
    },
    [answer, change],
  )

  const answerAgain = useCallback(
    (chatId: string) => {
      const chat = latest.current.find(({ id }) => id === chatId)
      if (!chat || running.current.has(chatId) || chat.messages.at(-1)?.role !== 'assistant') return
      const messages = chat.messages.slice(0, -1)
      change(latest.current.map((item) => (item === chat ? { ...chat, messages: [...messages, newAnswer()] } : item)))
      void answer(chatId, messages)
    },
    [answer, change],
  )

  const stop = useCallback((chatId: string) => running.current.get(chatId)?.abort(), [])

  useEffect(() => {
    const controllers = running.current
    return () => controllers.forEach((controller) => controller.abort())
  }, [])

  const value = useMemo(() => ({ chats, ask, answerAgain, stop }), [chats, ask, answerAgain, stop])
  return <ChatsContext value={value}>{children}</ChatsContext>
}

export function useChats(): Chats {
  const chats = useContext(ChatsContext)
  if (!chats) throw new Error('useChats must be used inside ChatsProvider')
  return chats
}
