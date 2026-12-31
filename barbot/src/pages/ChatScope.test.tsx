// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../../mock/handler'
import type { ChatRequest, ModelList } from '../api/types'
import { App } from '../App'
import { PreferencesProvider } from '../preferences'

const sent: ChatRequest[] = []
let handle: ReturnType<typeof createMockApi>

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  localStorage.clear()
  localStorage.setItem('barbot.language', 'en')
  sent.length = 0
  handle = createMockApi(Date.now, 0)
  vi.stubGlobal('fetch', (url: string, { method, headers, body }: RequestInit = {}) => {
    if (url === '/api/chat') sent.push(JSON.parse(body as string))
    return handle(new Request(new URL(url, 'http://mock.local'), { method, headers, body }))
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderAt(path = '/') {
  render(
    <PreferencesProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
}
const ask = async (question: string) => {
  await userEvent.type(screen.getByRole('textbox'), `${question}{Enter}`)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Answer again' })).toBeTruthy())
}
const openMenu = async () => userEvent.click(await screen.findByRole('button', { name: /^Searching in/ }))
const choose = async (name: RegExp) => {
  await openMenu()
  await userEvent.click(within(screen.getByRole('group', { name: 'Where to search?' })).getByRole('button', { name }))
}

it('searches all documents until the user chooses something else', async () => {
  renderAt()
  await screen.findByRole('button', { name: 'Searching in All documents. Click to change' })
  await ask('How does rollback work?')
  expect(sent[0].documentIds).toBeUndefined()
  expect(screen.queryByText('Searched in:')).toBeNull()
})

it('starts a chat with a collection, and answers only from it', async () => {
  renderAt('/collections')
  await userEvent.click(await screen.findByRole('link', { name: 'Chat with Security' }))
  expect(await screen.findByText('Documents searched: 2')).toBeTruthy()
  await ask('How does rollback work?')
  expect(sent[0].documentIds?.toSorted()).toEqual(['doc-1', 'doc-2'])
  expect(screen.getByText(/could not find this/)).toBeTruthy()
  expect(screen.getByText('Searched in:').textContent).toBe('Searched in: Security')

  // The same question finds the answer in the right collection.
  await choose(/Hydra/)
  await userEvent.click(screen.getByRole('button', { name: 'Answer again' }))
  expect(await screen.findByRole('button', { name: 'Source 1: Deployment Guide.docx' })).toBeTruthy()

  await userEvent.click(screen.getByRole('link', { name: 'New chat' }))
  expect(await screen.findByRole('button', { name: /Searching in All documents/ })).toBeTruthy()
})

it('searches documents chosen by hand', async () => {
  renderAt()
  await choose(/Choose documents/)
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByRole('button', { name: 'Done' })).toHaveProperty('disabled', true)
  expect(dialog.queryByLabelText(/מדיניות סיסמאות/)).toBeNull() // it failed, so it cannot be searched
  await userEvent.type(dialog.getByLabelText('Search by name'), 'api')
  await userEvent.click(dialog.getByRole('checkbox'))
  await userEvent.click(dialog.getByRole('button', { name: 'Done' }))

  expect(screen.getByRole('button', { name: 'Searching in API Notes.md. Click to change' })).toBeTruthy()
  await ask('What is the rate limit?')
  expect(sent[0].documentIds).toEqual(['doc-5'])
})

it('does not send answers from another scope to the model', async () => {
  renderAt()
  await screen.findByRole('button', { name: /^Searching in/ })
  await ask('How does rollback work?')
  await choose(/Security/)
  await ask('And AES-256?')
  expect(sent[1].messages).toEqual([{ role: 'user', content: 'And AES-256?' }])

  // Everything may be used again when all documents are searched.
  await choose(/All documents/)
  await ask('Anything else?')
  expect(sent[2].messages).toHaveLength(5)
})

it('does not send a question when nothing in the scope is ready', async () => {
  renderAt('/?collection=gone')
  expect(await screen.findByText(/no documents ready to search here/)).toBeTruthy()
  await userEvent.type(screen.getByRole('textbox'), 'Hello?{Enter}')
  expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', true)
  expect(sent).toHaveLength(0)
})

it('does not offer a choice that the server would ignore', async () => {
  const working = handle
  handle = async (request) => {
    const response = await working(request)
    if (!request.url.endsWith('/models')) return response
    const { canLimitDocuments, ...models } = (await response.json()) as ModelList
    return Response.json(models)
  }
  renderAt('/?collection=col-2')
  expect(await screen.findByText('Documents searched: 5')).toBeTruthy()
  await screen.findByRole('button', { name: /^Model:/ })
  expect(screen.queryByRole('button', { name: /^Searching in/ })).toBeNull()
  await ask('How does rollback work?')
  expect(sent[0].documentIds).toBeUndefined()

  await userEvent.click(screen.getByRole('link', { name: /^Collections/ }))
  await screen.findByRole('heading', { name: 'Security' })
  expect(screen.queryByRole('link', { name: 'Chat with Security' })).toBeNull()
})
