import type { Chat } from './chats'

// Chats are saved only in this browser, each under its own key: mazal.chat/<person>/<chat>.
// They hold questions, answers and passages from documents, so logging out deletes them.
const VERSION = 1

const prefixOf = (personId: string) => `mazal.chat/${encodeURIComponent(personId)}/`

/** Tells this tab about forgetChats. The browser tells only the other tabs. */
const forgotten = new EventTarget()

/** An answer that was being written when the page closed will not go on. */
const settle = (chat: Chat): Chat => ({
  ...chat,
  messages: chat.messages.map((message) =>
    message.role === 'assistant' && message.status === 'streaming' ? { ...message, status: 'stopped' } : message,
  ),
})

/** null for anything that this version cannot read. */
function parse(text: string | null): Chat | null {
  try {
    const { version, chat } = JSON.parse(text ?? 'null')
    return version === VERSION && typeof chat.id === 'string' && Array.isArray(chat.messages) ? settle(chat) : null
  } catch {
    return null
  }
}

function keysOf(personId: string): string[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(prefixOf(personId)))
  } catch {
    return [] // the browser does not allow saving
  }
}

/** The last used chat first. */
export const byLastUse = (a: Chat, b: Chat) => b.usedAt - a.usedAt

export const loadChats = (personId: string): Chat[] =>
  keysOf(personId)
    .flatMap((key) => parse(localStorage.getItem(key)) ?? [])
    .sort(byLastUse)

/** Returns false when there is no room, or the browser does not allow saving. */
export function saveChat(personId: string, chat: Chat): boolean {
  try {
    localStorage.setItem(prefixOf(personId) + chat.id, JSON.stringify({ version: VERSION, chat }))
    return true
  } catch {
    return false
  }
}

export function deleteSavedChat(personId: string, chatId: string): void {
  try {
    localStorage.removeItem(prefixOf(personId) + chatId)
  } catch {
    // Then nothing was saved either.
  }
}

/** Deletes all chats of a person, here and in other tabs. */
export function forgetChats(personId: string): void {
  for (const key of keysOf(personId)) localStorage.removeItem(key)
  forgotten.dispatchEvent(new CustomEvent('forgotten', { detail: personId }))
}

/** Calls `onChange` when another tab saves or deletes a chat (null), and `onForget` when all are deleted. */
export function watchChats(personId: string, onChange: (chatId: string, chat: Chat | null) => void, onForget: () => void) {
  const prefix = prefixOf(personId)
  const onStorage = ({ key, newValue }: StorageEvent) => {
    if (key === null) return onForget() // everything of this website was deleted
    if (!key.startsWith(prefix)) return
    const chat = parse(newValue)
    if (chat || newValue === null) onChange(key.slice(prefix.length), chat)
  }
  const onForgotten = (event: Event) => {
    if ((event as CustomEvent<string>).detail === personId) onForget()
  }
  window.addEventListener('storage', onStorage)
  forgotten.addEventListener('forgotten', onForgotten)
  return () => {
    window.removeEventListener('storage', onStorage)
    forgotten.removeEventListener('forgotten', onForgotten)
  }
}
