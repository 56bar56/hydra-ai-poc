// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../../mock/handler'
import { App } from '../App'
import { PreferencesProvider } from '../preferences'

let time: number
let finishAnswer: () => void

beforeEach(async () => {
  localStorage.setItem('barbot.language', 'en')
  time = Date.parse('2026-12-28T12:00:00Z')
  const handle = createMockApi(() => time)
  const form = new FormData()
  form.append('files', new File(['text'], 'slow.md'))
  const request = new Request('http://mock.local/api/documents', { method: 'POST' })
  await handle(Object.assign(request, { formData: async () => form }))
  const answer = new Promise<Response>((resolve) => {
    finishAnswer = () =>
      resolve(new Response('event: delta\ndata: {"text":"Hi"}\n\nevent: done\ndata: {"found":true,"inputTokens":1,"outputTokens":1}\n\n'))
  })
  vi.stubGlobal('fetch', async (url: string, { method, headers, body }: RequestInit = {}) =>
    url === '/api/chat' ? answer : handle(new Request(new URL(url, 'http://mock.local'), { method, headers, body })),
  )
  render(
    <PreferencesProvider>
      <MemoryRouter initialEntries={['/documents']}>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
  await screen.findByText('slow.md')
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const statusOf = (name: string) => screen.getByText(name).closest('tr')!.querySelector('.status')!
const press = async (element: Element, times: number) => {
  for (let i = 0; i < times; i++) await userEvent.click(element)
}
const whip = () => screen.queryByTestId('whip')

it('appears after five clicks on the status of a working file, until the file is ready', async () => {
  await press(statusOf('slow.md'), 4)
  expect(whip()).toBeNull()
  await press(statusOf('slow.md'), 1)
  expect(whip()).toBeTruthy()
  await press(statusOf('slow.md'), 2)
  expect(whip()).toBeTruthy()
  time += 60_000
  await waitFor(() => expect(whip()).toBeNull(), { timeout: 4000 })
})

it('stays hidden for files that are ready, and Escape puts it away', async () => {
  await press(statusOf('API Notes.md'), 6)
  expect(whip()).toBeNull()
  await press(statusOf('slow.md'), 5)
  expect(whip()).toBeTruthy()
  await userEvent.keyboard('{Escape}')
  expect(whip()).toBeNull()
})

it('also appears while the assistant is thinking, until the answer is done', async () => {
  time += 60_000 // the file is ready, so only the answer counts
  await waitFor(() => expect(statusOf('slow.md').textContent).toBe('Ready'), { timeout: 4000 })
  await userEvent.click(screen.getByRole('link', { name: 'Chat' }))
  await userEvent.type(screen.getByRole('textbox'), 'Hello?{Enter}')
  const thinking = await waitFor(() => {
    const line = document.querySelector('.working')
    expect(line).toBeTruthy()
    return line!
  })
  await press(thinking, 4)
  expect(whip()).toBeNull()
  await press(thinking, 1)
  expect(whip()).toBeTruthy()
  finishAnswer()
  await screen.findByText('Hi')
  await waitFor(() => expect(whip()).toBeNull())
}, 10_000)
