import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from './api/client'
import type { ChatErrorCode, ChatTurn, Citation, ModelList, Rating } from './api/types'
import { useApi } from './api/useApi'
import { useLogin } from './login'
import { byLastUse, deleteSavedChat, loadChats, saveChat, watchChats } from './savedChats'
import { ALL_DOCUMENTS, isSameScope, type ResolvedScope, type Scope } from './scope'

export interface UserMessage {
  role: 'user'
  content: string
  /** What the question searched. */
  scope: Scope
  /** The scope's name at that time. */
  scopeName: string
}

export interface AssistantMessage {
  role: 'assistant'
  /** A UUID. The rating is saved under it. */
  id: string
  /** The model that was chosen when the question was asked. */
  model: string | null
  rating: Rating | null
  content: string
  citations: Citation[]
  status: 'streaming' | 'done' | 'stopped' | 'failed'
  error: ChatErrorCode | null
  /** False when the documents do not contain the answer. */
  found: boolean
  tokens: number | null
}

export type Message = UserMessage | AssistantMessage

export const MAX_CHAT_TITLE = 200

export interface Chat {
  /** A UUID. */
  id: string
  /** The first question, until the user renames the chat. */
  title: string
  /** When the last question was asked, in milliseconds. */
  usedAt: number
  /** What the next question searches. */
  scope: Scope
  messages: Message[]
}

interface Chats {
  /** The last used one first. */
  chats: Chat[]
  /** True until the saved chats are here. */
  loading: boolean
  /** True when the browser has no room, so the last change will be lost when the page reloads. */
  notSaved: boolean
  rename: (chatId: string, title: string) => void
  remove: (chatId: string) => void
  /** Asks a question, in a new chat when `chatId` is null. Returns the chat's id. */
  ask: (chatId: string | null, question: string, scope: ResolvedScope) => string
  /** Replaces the last answer with a new one, from the given scope. */
  answerAgain: (chatId: string, scope: ResolvedScope) => void
  setScope: (chatId: string, scope: Scope) => void
  /** Saves what the user thinks of an answer. null takes the rating back. */
  rate: (chatId: string, messageIndex: number, rating: Rating | null) => Promise<void>
  /** null until they are loaded. */
  models: ModelList | null
  setModels: (models: ModelList) => void
  /** False when the server would ignore the scope and search all documents. */
  canChooseScope: boolean
  stop: (chatId: string) => void
}

const ChatsContext = createContext<Chats | null>(null)

/** crypto.randomUUID does not exist on plain HTTP pages, except on localhost. */
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

const newAnswer = (model: string | null): AssistantMessage => ({
  role: 'assistant',
  id: newId(),
  model,
  rating: null,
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
 * Answers from another scope are left out too, or else the model could repeat what is outside this one.
 */
export function toTurns(messages: Message[]): ChatTurn[] {
  const turns: ChatTurn[] = []
  const scope = messages.findLast((message) => message.role === 'user')?.scope ?? ALL_DOCUMENTS
  messages.forEach((message, index) => {
    if (message.role !== 'user') return
    const answer = messages[index + 1]
    const isCurrent = !messages.slice(index + 1).some(({ role }) => role === 'user')
    if (isCurrent) {
      turns.push({ role: 'user', content: message.content })
    } else if (
      answer?.role === 'assistant' &&
      answer.content &&
      (scope.kind === 'all' || isSameScope(message.scope, scope))
    ) {
      turns.push({ role: 'user', content: message.content }, { role: 'assistant', content: answer.content })
    }
  })
  return turns
}

/** Holds the chats, so an answer keeps arriving when the user changes screens. They are saved in this browser. */
export function ChatsProvider({ children }: { children: ReactNode }) {
  const [chats, setChats] = useState<Chat[]>([])
  const { me } = useLogin()
  const personId = me?.id ?? null
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [notSaved, setNotSaved] = useState(false)
  const { data: models, update: updateModels } = useApi(api.listModels)
  const canChooseScope = models?.canLimitDocuments ?? false
  const currentModel = useRef<string | null>(null)
  useEffect(() => {
    currentModel.current = models?.current ?? null
  }, [models])
  const latest = useRef(chats)
  const running = useRef(new Map<string, AbortController>())
  const savedFor = useRef<string | null>(null)

  /** Shows the chats without saving them. */
  const show = useCallback((next: Chat[]) => {
    latest.current = next
    setChats(next)
  }, [])

  const unsaved = useRef(new Set<string>())
  const save = useCallback((chat: Chat) => {
    if (savedFor.current === null) return
    if (saveChat(savedFor.current, chat)) unsaved.current.delete(chat.id)
    else unsaved.current.add(chat.id)
    setNotSaved(unsaved.current.size > 0)
  }, [])

  /** Shows the chats, and saves those that changed. An answer that is being written is saved at its start and end. */
  const change = useCallback(
    (next: Chat[]) => {
      const before = new Map(latest.current.map((chat) => [chat.id, chat]))
      show(next)
      for (const chat of next) {
        const old = before.get(chat.id)
        const isNextPiece = isAnswering(chat) && isAnswering(old) && old?.messages.length === chat.messages.length
        if (chat !== old && !isNextPiece) save(chat)
      }
    },
    [save, show],
  )

  useEffect(() => {
    if (personId === null) return
    savedFor.current = personId
    // A question may have been asked before it was known who asks.
    const early = latest.current
    show([...early, ...loadChats(personId).filter(({ id }) => !early.some((chat) => chat.id === id))])
    early.forEach(save)
    setLoadedFor(personId)

    const onChange = (chatId: string, chat: Chat | null) => {
      if (chat && running.current.has(chatId)) return // this tab saves its own answer when it ends
      if (!chat) running.current.get(chatId)?.abort()
      const others = latest.current.filter(({ id }) => id !== chatId)
      show(chat ? [...others, chat].sort(byLastUse) : others)
    }
    const onForget = () => {
      show([])
      running.current.forEach((controller) => controller.abort())
    }
    // Keeps the part of an answer that has arrived when the page is reloaded or closed.
    const onLeave = () => {
      latest.current.filter(isAnswering).forEach(save)
      // The browser cuts the connection now. Without this, that would be saved as a failure.
      running.current.forEach((controller) => controller.abort())
    }
    window.addEventListener('pagehide', onLeave)
    const stopWatching = watchChats(personId, onChange, onForget)
    return () => {
      window.removeEventListener('pagehide', onLeave)
      stopWatching()
      savedFor.current = null // an answer that is stopped now must not come back after the chats were deleted
    }
  }, [personId, save, show])

  const answer = useCallback(
    async (chatId: string, messages: Message[], documentIds: string[] | null) => {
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
          { messages: toTurns(messages), ...(documentIds && { documentIds }) },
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
    (chatId: string | null, question: string, { scope, name, documentIds }: ResolvedScope) => {
      const existing = latest.current.find(({ id }) => id === chatId)
      if (existing && running.current.has(existing.id)) return existing.id

      const chat = existing ?? { id: newId(), title: question.slice(0, MAX_CHAT_TITLE), usedAt: 0, scope, messages: [] }
      const messages: Message[] = [...chat.messages, { role: 'user', content: question, scope, scopeName: name }]
      change([
        { ...chat, scope, usedAt: Date.now(), messages: [...messages, newAnswer(currentModel.current)] },
        ...latest.current.filter(({ id }) => id !== chat.id),
      ])
      void answer(chat.id, messages, documentIds)
      return chat.id
    },
    [answer, change],
  )

  const answerAgain = useCallback(
    (chatId: string, { scope, name, documentIds }: ResolvedScope) => {
      const chat = latest.current.find(({ id }) => id === chatId)
      const question = chat?.messages.at(-2)
      if (!chat || question?.role !== 'user' || running.current.has(chatId)) return
      const messages: Message[] = [...chat.messages.slice(0, -2), { ...question, scope, scopeName: name }]
      change(latest.current.map((item) => (item === chat ? { ...chat, messages: [...messages, newAnswer(currentModel.current)] } : item)))
      void answer(chatId, messages, documentIds)
    },
    [answer, change],
  )

  const setScope = useCallback(
    (chatId: string, scope: Scope) =>
      change(latest.current.map((chat) => (chat.id === chatId ? { ...chat, scope } : chat))),
    [change],
  )

  const rate = useCallback(
    async (chatId: string, messageIndex: number, rating: Rating | null) => {
      const messages = latest.current.find(({ id }) => id === chatId)?.messages
      const [question, rated] = [messages?.[messageIndex - 1], messages?.[messageIndex]]
      if (question?.role !== 'user' || rated?.role !== 'assistant') return

      if (rating) {
        await api.saveFeedback(rated.id, {
          ...rating,
          question: question.content,
          answer: rated.content,
          sources: rated.citations.map(({ documentId, documentName, location }) => ({ documentId, documentName, location })),
          model: rated.model,
        })
      } else {
        await api.deleteFeedback(rated.id)
      }
      // The chat may have changed while this was saved, so find the answer by its ID.
      const isRated = (message: Message): message is AssistantMessage =>
        message.role === 'assistant' && message.id === rated.id
      change(
        latest.current.map((chat) =>
          chat.messages.some(isRated)
            ? { ...chat, messages: chat.messages.map((message) => (isRated(message) ? { ...message, rating } : message)) }
            : chat,
        ),
      )
    },
    [change],
  )

  const rename = useCallback(
    (chatId: string, title: string) => change(latest.current.map((chat) => (chat.id === chatId ? { ...chat, title } : chat))),
    [change],
  )

  const remove = useCallback(
    (chatId: string) => {
      show(latest.current.filter(({ id }) => id !== chatId))
      running.current.get(chatId)?.abort()
      if (savedFor.current !== null) deleteSavedChat(savedFor.current, chatId)
      unsaved.current.delete(chatId)
      setNotSaved(unsaved.current.size > 0)
      // There is more room now, so try again what did not fit before.
      latest.current.filter(({ id }) => unsaved.current.has(id)).forEach(save)
    },
    [save, show],
  )

  const setModels = useCallback((next: ModelList) => updateModels(() => next), [updateModels])

  const stop = useCallback((chatId: string) => running.current.get(chatId)?.abort(), [])

  useEffect(() => {
    const controllers = running.current
    return () => controllers.forEach((controller) => controller.abort())
  }, [])

  const value = useMemo(
    () => ({ chats, loading: loadedFor === null, notSaved, ask, answerAgain, setScope, rename, remove, rate, models, setModels, canChooseScope, stop }),
    [chats, loadedFor, notSaved, ask, answerAgain, setScope, rename, remove, rate, models, setModels, canChooseScope, stop],
  )
  return <ChatsContext value={value}>{children}</ChatsContext>
}

export function useChats(): Chats {
  const chats = useContext(ChatsContext)
  if (!chats) throw new Error('useChats must be used inside ChatsProvider')
  return chats
}
