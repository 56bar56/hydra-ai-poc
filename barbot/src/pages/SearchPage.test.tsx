// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../../mock/handler'
import type { SearchHit } from '../api/types'
import { App } from '../App'
import { PreferencesProvider } from '../preferences'

let search: (query: URLSearchParams) => Response | null
const chats: unknown[] = []

beforeEach(() => {
  localStorage.setItem('barbot.language', 'en')
  search = () => null
  chats.length = 0
  const handle = createMockApi(Date.now, 0)
  vi.stubGlobal('fetch', async (path: string, { method, headers, body }: RequestInit = {}) => {
    const url = new URL(path, 'http://mock.local')
    if (url.pathname === '/api/chat') chats.push(JSON.parse(body as string))
    const response = url.pathname === '/api/search' ? search(url.searchParams) : null
    return response ?? handle(new Request(url, { method, headers, body }))
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderAt(path: string) {
  render(
    <PreferencesProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
}
const box = () => screen.getByRole('searchbox')
const hit = (documentName: string, value: string, text = 'some text'): SearchHit => ({
  documentId: documentName, documentName, location: { kind: 'page', value }, text, score: 1,
})

it('finds a passage, marks the word and opens it in the document', async () => {
  renderAt('/search')
  await userEvent.type(box(), 'rollback{Enter}')
  const result = await screen.findByRole('link', { name: /Page 7/ })
  expect(result.querySelector('mark')?.textContent).toBe('rollback')
  await userEvent.click(result)
  expect((await screen.findByRole('heading', { name: 'Page 7' })).closest('section')?.className).toContain('passage-target')
})

it('can leave a document that was opened at a passage', async () => {
  // Newer browsers return a promise, which jsdom does not have.
  Element.prototype.scrollIntoView = (async () => {}) as unknown as Element['scrollIntoView']
  try {
    renderAt('/documents/doc-3?location=page%3A7')
    await screen.findByRole('heading', { name: 'Page 7' })
    await userEvent.click(screen.getByRole('link', { name: 'Search' }))
    expect(await screen.findByRole('searchbox')).toBeTruthy()
  } finally {
    delete (Element.prototype as Partial<Element>).scrollIntoView
  }
})

it('groups the passages by document, the closest document first', async () => {
  search = (params) => {
    expect(params.get('limit')).toBe('20')
    return Response.json([hit('b.pdf', '3'), hit('a.pdf', '1'), hit('b.pdf', '9')])
  }
  renderAt('/search?q=text')
  expect(await screen.findByText(/^Passages: 3 · Documents: 2/)).toBeTruthy()
  expect(screen.getAllByRole('heading', { level: 2, name: /pdf$/ }).map((item) => item.textContent)).toEqual(['PDFb.pdf', 'PDFa.pdf'])
  expect(screen.getAllByRole('link', { name: /^Page/ }).map((item) => item.textContent)).toEqual([
    'Page 3some text', 'Page 9some text', 'Page 1some text',
  ])
})

it('filters the results by type and collection', async () => {
  search = () => Response.json([{ ...hit('one.pdf', '1'), documentId: 'doc-2' }, { ...hit('two.docx', '1'), documentId: 'doc-3' }])
  renderAt('/search?q=text')
  await userEvent.selectOptions(await screen.findByLabelText('Type'), 'pdf')
  expect(screen.queryByText('two.docx')).toBeNull()
  await userEvent.selectOptions(await screen.findByLabelText('Collection'), 'צוות Hydra')
  expect(screen.getByText('None of the 2 closest results match the filters.')).toBeTruthy()
  await userEvent.selectOptions(screen.getByLabelText('Type'), 'All types')
  expect(screen.getByText('two.docx')).toBeTruthy()
  expect(screen.queryByText('one.pdf')).toBeNull()
})

it('takes the words to the chat, for the user to change and send', async () => {
  renderAt('/search?q=rollback&collection=col-1')
  await userEvent.click(await screen.findByRole('link', { name: 'Ask AI about “rollback”' }))
  expect(await screen.findByRole('button', { name: /^Searching in צוות Hydra/ })).toBeTruthy()
  expect(screen.getByRole('textbox')).toHaveProperty('value', 'rollback')
  expect(chats).toHaveLength(0)
  await userEvent.type(screen.getByRole('textbox'), ' steps?{Enter}')
  await waitFor(() => expect(chats).toMatchObject([{ messages: [{ content: 'rollback steps?' }] }]))
})

it('says when nothing was found, and can try again after an error', async () => {
  search = () => Response.json([])
  renderAt('/search?q=nothing')
  expect(await screen.findByText('No passages were found. Try other words.')).toBeTruthy()

  search = () => new Response(null, { status: 503 })
  await userEvent.clear(box())
  await userEvent.type(box(), 'rollback{Enter}')
  expect((await screen.findByRole('alert')).textContent).toMatch('not available right now')
  search = () => null
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('link', { name: /Page 7/ })).toBeTruthy()
})
