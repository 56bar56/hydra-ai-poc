// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../mock/handler'
import { App } from './App'
import { PreferencesProvider } from './preferences'

const PASSAGE = { location: { kind: 'page', value: '40' }, text: 'כרייה וחציבה -0.67*** 0.08' }
const HIT = { ...PASSAGE, documentId: 'doc-2', documentName: 'דרישות אבטחה.pdf', score: 1 }
const ANSWER = [
  ['delta', { text: 'הערך הוא -7.1 [1]' }],
  ['citation', { number: 1, documentId: 'doc-2', documentName: HIT.documentName, location: HIT.location, passage: PASSAGE.text, quote: '-0.67*** 0.08' }],
  ['done', { found: true, inputTokens: 1, outputTokens: 1 }],
]

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('barbot.language', 'en')
  const handle = createMockApi()
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/passages')) return Response.json([PASSAGE])
    if (url.startsWith('/api/search')) return Response.json([HIT])
    if (url === '/api/chat') return new Response(ANSWER.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(''))
    return handle(new Request(new URL(url, 'http://mock.local'), { method: init?.method, body: init?.body }))
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function open(path: string) {
  render(
    <PreferencesProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
}
const together = (area: string) => [...document.querySelectorAll(`${area} bdi[dir=ltr]`)].map(({ textContent }) => textContent)

it.each([
  ['the page of a document', '/documents/doc-2', '.passage'],
  ['search results', '/search?q=כרייה', '.search-text'],
])('keeps signs with their number in %s', async (_, path, area) => {
  open(path)
  await waitFor(() => expect(together(area)).toEqual(['-0.67***']))
})

it('keeps signs with their number in an answer and its source', async () => {
  open('/')
  await userEvent.type(screen.getByRole('textbox'), 'מה הערך?{Enter}')
  await userEvent.click(await screen.findByRole('button', { name: /^Source 1/ }))
  expect(together('.answer-text')).toEqual(['-7.1'])
  expect(together('.source-panel blockquote')).toEqual(['-0.67***'])
  expect(document.querySelector('.source-panel mark')?.textContent).toBe('-0.67*** 0.08')
})
