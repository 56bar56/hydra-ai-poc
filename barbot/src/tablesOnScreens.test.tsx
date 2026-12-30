// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../mock/handler'
import { App } from './App'
import { PreferencesProvider } from './preferences'

const TABLE = '| שם | ערך |\n|---|---|\n| כרייה \\| חציבה | -0.67*** |\n| בינוי | 0.12 |'
const QUOTE = '| כרייה \\| חציבה | -0.67*** |'
const LOCATION = { kind: 'section', value: 'ענפים' }
const HIT = { text: `An English sentence that is much longer than the Hebrew table below it, as in many papers\n${TABLE}`, location: LOCATION, documentId: 'doc-3', documentName: 'ענפים.docx', score: 1 }
const ANSWER = [
  ['delta', { text: 'הערך הוא -0.67 [1]' }],
  ['citation', { number: 1, documentId: 'doc-3', documentName: HIT.documentName, location: LOCATION, passage: HIT.text, quote: QUOTE }],
  ['done', { found: true, inputTokens: 1, outputTokens: 1 }],
]
let passage = HIT.text

beforeEach(() => {
  passage = HIT.text
  localStorage.clear()
  localStorage.setItem('barbot.language', 'en')
  const handle = createMockApi()
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/passages')) return Response.json([{ location: LOCATION, text: passage }])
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
const cells = (table: HTMLElement) => [...table.querySelectorAll('tr')].map((row) => [...row.children].map((cell) => cell.textContent))

async function expectTable() {
  const table = await screen.findByRole('table')
  expect(cells(table)).toEqual([['שם', 'ערך'], ['כרייה | חציבה', '-0.67***'], ['בינוי', '0.12']])
  expect(within(table).getAllByRole('columnheader')).toHaveLength(2)
  // The first column is on the right, and only the table scrolls.
  expect(table.parentElement).toHaveProperty('dir', 'rtl')
  expect(table.parentElement!.className).toContain('table-scroll')
  return table
}

it.each([
  ['on the page of a document', '/documents/doc-3'],
  ['in search results', '/search?q=כרייה'],
])('shows a table %s', async (_, path) => {
  open(path)
  await expectTable()
})

it('shows a table in the source of an answer, with a quote over several cells', async () => {
  open('/')
  await userEvent.type(screen.getByRole('textbox'), 'מה הערך?{Enter}')
  await userEvent.click(await screen.findByRole('button', { name: /^Source 1/ }))
  const table = await expectTable()
  expect([...table.querySelectorAll('mark')].map(({ textContent }) => textContent)).toEqual(['כרייה | חציבה', '-0.67***'])
})

it('shows a very long table in parts', async () => {
  passage = `| n |\n|---|\n${Array.from({ length: 1200 }, (_, i) => `| ${i} |\n`).join('')}`
  open('/documents/doc-3')
  expect((await screen.findByRole('table')).querySelectorAll('tbody tr')).toHaveLength(500)
  await userEvent.click(screen.getByRole('button', { name: 'Show more rows (500 of 1200)' }))
  await userEvent.click(screen.getByRole('button', { name: 'Show more rows (1000 of 1200)' }))
  expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(1200)
  expect(screen.queryByRole('button', { name: /more rows/ })).toBeNull()
})
