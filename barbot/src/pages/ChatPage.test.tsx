// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../../mock/handler'
import { App } from '../App'
import type { ChatEvent, ChatTurn } from '../api/types'
import { PreferencesProvider } from '../preferences'

const sent: ChatTurn[][] = []
/** Set to answer with these events instead of the mock API's answer. */
let scripted: ChatEvent[] | null
let chatDelayMs: number

const stream = (events: ChatEvent[]) =>
  events.map(({ type, ...data }) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`).join('')

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('barbot.language', 'en')
  sent.length = 0
  scripted = null
  chatDelayMs = 0
  let handle: ReturnType<typeof createMockApi> | undefined
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/chat') {
      sent.push(JSON.parse(init!.body as string).messages)
      if (scripted) return new Response(stream(scripted))
    }
    handle ??= createMockApi(Date.now, chatDelayMs)
    return handle(new Request(new URL(url, 'http://mock.local'), { method: init?.method, body: init?.body }))
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderChat() {
  render(
    <PreferencesProvider>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
}
const ask = (question: string) => userEvent.type(screen.getByRole('textbox'), `${question}{Enter}`)

it('answers with a source that opens, marks the quote and returns focus when closed', async () => {
  renderChat()
  await ask('How does rollback work?')
  const marker = await screen.findByRole('button', { name: 'Source 1: Deployment Guide.docx' })
  await userEvent.click(marker)

  const panel = screen.getByRole('complementary', { name: 'Source' })
  expect(panel.querySelector('mark')?.textContent).toMatch(/automatic rollback/)
  expect(within(panel).getByText('7')).toBeTruthy()

  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('complementary', { name: 'Source' })).toBeNull()
  expect(document.activeElement).toBe(marker)
})

it('opens the document at the cited passage', async () => {
  renderChat()
  await ask('How does rollback work?')
  await userEvent.click(await screen.findByRole('button', { name: 'Source 1: Deployment Guide.docx' }))
  await userEvent.click(screen.getByRole('link', { name: 'Open document' }))
  expect((await screen.findByRole('heading', { name: 'Page 7' })).closest('section')?.className).toContain('passage-target')
})

it('says that nothing was found, also after the model wrote that it searches again', async () => {
  scripted = [
    { type: 'delta', text: 'Let me search again.' },
    { type: 'done', found: false, inputTokens: 1, outputTokens: 1 },
  ]
  renderChat()
  await ask('How does rollback work?')
  expect(await screen.findByText('Let me search again.')).toBeTruthy()
  expect(await screen.findByText(/I could not find this in your documents/)).toBeTruthy()
})

it('says when nothing was found', async () => {
  renderChat()
  await ask('Who won the football?')
  expect(await screen.findByText(/^I could not find this in your documents\./)).toBeTruthy()
  expect(await screen.findByText(/Try other words/)).toBeTruthy()
  expect(screen.queryByText(/without a source/)).toBeNull()
})

it('warns about an answer without sources and leaves unknown markers as text', async () => {
  scripted = [
    { type: 'delta', text: 'Trust me [4].' },
    { type: 'done', found: true, inputTokens: 1, outputTokens: 1 },
  ]
  renderChat()
  await ask('Anything?')
  expect(await screen.findByText(/without a source/)).toBeTruthy()
  expect(screen.getByText('Trust me [4].')).toBeTruthy()
})

it('does not load images or links from an answer', async () => {
  scripted = [
    { type: 'delta', text: '![x](http://evil.test/a.png) [click](http://evil.test) <b>raw</b> `list[1]`' },
    { type: 'done', found: true, inputTokens: 1, outputTokens: 1 },
  ]
  renderChat()
  await ask('Anything?')
  const answer = (await screen.findByText(/click/)).closest('.answer-text')!
  expect(answer.querySelector('img, a, b, button')).toBeNull()
  expect(answer.querySelector('code')?.textContent).toBe('list[1]')
})

it('shows a failure, retries it and leaves it out of the next question', async () => {
  scripted = [{ type: 'error', code: 'model_unavailable' }]
  renderChat()
  await ask('First')
  expect((await screen.findByRole('alert')).textContent).toMatch(/language model is not available/)

  await ask('Second')
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1]).toEqual([{ role: 'user', content: 'Second' }])

  scripted = [{ type: 'delta', text: 'Fine.' }, { type: 'done', found: true, inputTokens: 1, outputTokens: 1 }]
  await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Fine.')).toBeTruthy()
  expect(sent[2]).toEqual(sent[1])

  await ask('Third')
  await waitFor(() => expect(sent).toHaveLength(4))
  expect(sent[3]).toEqual([
    { role: 'user', content: 'Second' },
    { role: 'assistant', content: 'Fine.' },
    { role: 'user', content: 'Third' },
  ])
})

it('treats a stream that breaks off as a failure', async () => {
  scripted = [{ type: 'delta', text: 'Half an ans' }]
  renderChat()
  await ask('Anything?')
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.getByText('Half an ans')).toBeTruthy()
})

it('stops an answer and keeps the part that arrived', async () => {
  chatDelayMs = 50
  renderChat()
  await ask('How does rollback work?')
  await screen.findByText(/Here is/)
  await userEvent.click(screen.getByRole('button', { name: 'Stop' }))
  expect(await screen.findByText('The answer was stopped.')).toBeTruthy()
  expect(screen.getByText(/Here is/)).toBeTruthy()
})

it('keeps chats in the sidebar and starts a new one', async () => {
  renderChat()
  await ask('How does rollback work?')
  await screen.findByRole('list', { name: 'Sources' })
  await userEvent.click(screen.getByRole('link', { name: 'New chat' }))
  expect(screen.getByText('Ask anything about your knowledge base')).toBeTruthy()
  await userEvent.click(screen.getByRole('link', { name: 'How does rollback work?' }))
  expect(screen.getByRole('list', { name: 'Sources' })).toBeTruthy()
})
