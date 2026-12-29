// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../mock/handler'
import { App } from './App'
import { browser } from './browser'
import { PreferencesProvider } from './preferences'

const person = { email: '' }
let chatDelayMs: number
let handle: ReturnType<typeof createMockApi>
let sent: { messages: unknown[] }[]
let address: string

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  localStorage.clear()
  localStorage.setItem('barbot.language', 'en')
  person.email = 'dana@example.org'
  sent = []
  useDelay(0)
  vi.stubGlobal('fetch', (url: string, { method = 'GET', headers, body }: RequestInit = {}) => {
    if (url === '/api/chat') sent.push(JSON.parse(body as string))
    return handle(new Request(new URL(url, 'http://mock.local'), { method, headers, body }))
  })
  for (const name of ['go', 'reload'] as const) vi.spyOn(browser, name).mockReturnValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function useDelay(ms: number) {
  chatDelayMs = ms
  handle = createMockApi(Date.now, chatDelayMs, person)
}
function Address() {
  address = useLocation().pathname
  return null
}
/** Opens the app as after a reload: only what the browser saved is still there. */
function open(path = '/') {
  cleanup()
  render(
    <PreferencesProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <Address />
      </MemoryRouter>
    </PreferencesProvider>,
  )
}
const QUESTION = 'How does rollback work?'
const ask = (question: string) => userEvent.type(screen.getByRole('textbox'), `${question}{Enter}`)
const savedKeys = () => Object.keys(localStorage).filter((key) => key.startsWith('mazal.chat/'))
const saved = () => savedKeys().map((key) => JSON.parse(localStorage.getItem(key)!).chat)
const dialog = () => within(screen.getByRole('dialog'))
const names = () => within(screen.getByRole('navigation', { name: 'Recent' })).getAllByRole('link').map((link) => link.textContent)
async function askAndWait(question = QUESTION) {
  await ask(question)
  await waitFor(() => expect(saved().some(({ title, messages }) => title === question && messages.at(-1).status === 'done')).toBe(true))
}
async function choose(action: 'Rename' | 'Delete', title = QUESTION) {
  await userEvent.click(screen.getByRole('button', { name: `Options for ${title}` }))
  await userEvent.click(screen.getByRole('button', { name: action }))
}

it('keeps a chat after a reload, with its sources and rating, and goes on with it', async () => {
  open()
  await screen.findByText('דנה לוי')
  await askAndWait()
  await userEvent.click(screen.getByRole('button', { name: 'Good answer' }))
  await screen.findByText('Thanks, your feedback was saved.')

  open(address)
  await userEvent.click(await screen.findByRole('button', { name: 'Source 1: Deployment Guide.docx' }))
  expect(screen.getByRole('complementary', { name: 'Source' }).querySelector('mark')?.textContent).toMatch(/automatic rollback/)
  expect(screen.getByRole('button', { name: 'Good answer' }).getAttribute('aria-pressed')).toBe('true')

  await ask('And how fast?')
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1].messages).toHaveLength(3)
  expect(names()).toEqual([QUESTION])
})

it('keeps what was asked before it was known who asks', async () => {
  open()
  await askAndWait()
  open()
  expect(await screen.findByRole('link', { name: QUESTION })).toBeTruthy()
})

it('shows the last used chat first', async () => {
  open()
  await askAndWait()
  await userEvent.click(screen.getByRole('link', { name: 'New chat' }))
  await askAndWait('What about AES-256?')
  await userEvent.click(screen.getByRole('link', { name: QUESTION }))
  await ask('More?')
  await waitFor(() => expect(names()).toEqual([QUESTION, 'What about AES-256?']))
  open()
  await screen.findByRole('link', { name: QUESTION })
  expect(names()).toEqual([QUESTION, 'What about AES-256?'])
})

it('keeps the part of an answer that arrived before a reload', async () => {
  useDelay(50)
  open()
  await screen.findByText('דנה לוי')
  await ask(QUESTION)
  await screen.findByText(/Here is/)
  window.dispatchEvent(new Event('pagehide'))
  open(address)
  expect(await screen.findByText('The answer was stopped.')).toBeTruthy()
  expect(screen.getByText(/Here is/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Answer again' })).toBeTruthy()
})

it('renames a chat', async () => {
  open()
  await askAndWait()
  await choose('Rename')
  const name = dialog().getByLabelText('Chat name')
  await userEvent.clear(name)
  expect(dialog().getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
  await userEvent.type(name, 'פריסה{Enter}')
  expect(screen.queryByRole('dialog')).toBeNull()
  open()
  expect(await screen.findByRole('link', { name: 'פריסה' })).toBeTruthy()
})

it('deletes the open chat after a confirmation, also while it is answered', async () => {
  useDelay(50)
  open()
  await screen.findByText('דנה לוי')
  await ask(QUESTION)
  await screen.findByText(/Here is/)
  await choose('Delete')
  await userEvent.click(dialog().getByRole('button', { name: 'Cancel' }))
  expect(savedKeys()).toHaveLength(1)
  await choose('Delete')
  await userEvent.click(dialog().getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(address).toBe('/'))
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(savedKeys()).toEqual([])
  expect(screen.getByText('No chats yet')).toBeTruthy()
})

it('closes the menu with Escape and with a click elsewhere', async () => {
  open()
  await askAndWait()
  const button = screen.getByRole('button', { name: `Options for ${QUESTION}` })
  await userEvent.click(button)
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull()
  expect(document.activeElement).toBe(button)
  await userEvent.click(button)
  await userEvent.click(screen.getByRole('heading', { name: 'Recent' }))
  expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull()
})

it('goes to a new chat when the address is of an unknown chat', async () => {
  open('/chat/unknown')
  await waitFor(() => expect(address).toBe('/'))
})

it('shows each person only their own chats', async () => {
  open()
  await askAndWait()
  person.email = 'omer@example.org'
  open()
  await screen.findByText('Omer Katz')
  expect(await screen.findByText('No chats yet')).toBeTruthy()
  person.email = 'dana@example.org'
  open()
  expect(await screen.findByRole('link', { name: QUESTION })).toBeTruthy()
})

it('deletes only the chats of the person who logs out, after asking', async () => {
  open()
  await askAndWait()
  localStorage.setItem('mazal.chat/p-2/x', 'of someone else')
  await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
  expect(browser.go).not.toHaveBeenCalled()
  await userEvent.click(dialog().getByRole('button', { name: 'Log out' }))
  await waitFor(() => expect(browser.go).toHaveBeenCalled())
  expect(savedKeys()).toEqual(['mazal.chat/p-2/x'])
})

it('deletes the chats of someone who was removed from the workspace, also while one is answered', async () => {
  useDelay(100)
  open()
  await screen.findByText('דנה לוי')
  await ask(QUESTION)
  await screen.findByText(/Here is/)
  person.email = 'gil@example.org' // not a member
  const request = vi.mocked(fetch)
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url !== '/api/me') return request(url, init)
    return Response.json({ id: 'p-1', name: 'Dana', email: 'dana@example.org', canLogOut: true, role: null })
  })
  expect(await screen.findByRole('heading', { name: /do not belong to a workspace/ }, { timeout: 8000 })).toBeTruthy()
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(savedKeys()).toEqual([])
}, 12_000)

it('follows what another tab saves and deletes', async () => {
  open()
  await askAndWait()
  const [key] = savedKeys()
  const old = localStorage.getItem(key)!
  const other = old.replace(`"title":"${QUESTION}"`, '"title":"Renamed there"')
  const tell = (newValue: string | null) => window.dispatchEvent(new StorageEvent('storage', { key, newValue }))
  tell(other)
  expect(await screen.findByRole('link', { name: 'Renamed there' })).toBeTruthy()
  tell(null)
  expect(await screen.findByText('No chats yet')).toBeTruthy()
})

it('says when there is no room, until there is room again', async () => {
  open()
  await askAndWait()
  await userEvent.click(screen.getByRole('link', { name: 'New chat' }))
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
  await ask('What about AES-256?')
  expect((await screen.findByRole('alert')).textContent).toMatch(/no room to save/)
  await screen.findByRole('list', { name: 'Sources' })
  setItem.mockRestore()

  await choose('Delete')
  await userEvent.click(dialog().getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(saved().map(({ title }) => title)).toEqual(['What about AES-256?'])
})

it('ignores saved data that it cannot read', async () => {
  localStorage.setItem('mazal.chat/p-1/a', '{broken')
  localStorage.setItem('mazal.chat/p-1/b', '{"version":99,"chat":{}}')
  open()
  expect(await screen.findByText('No chats yet')).toBeTruthy()
  expect(savedKeys()).toHaveLength(2)
})
