// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../../mock/handler'
import type { SavedFeedback } from '../api/types'
import { App } from '../App'
import { PreferencesProvider } from '../preferences'

let handle: ReturnType<typeof createMockApi>

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('barbot.language', 'en')
  handle = createMockApi(Date.now, 0)
  vi.stubGlobal('fetch', (url: string, { method, headers, body }: RequestInit = {}) =>
    handle(new Request(new URL(url, 'http://mock.local'), { method, headers, body })),
  )
  render(
    <PreferencesProvider>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
  await screen.findByRole('button', { name: /^Model: Qwen3 4B/ })
  await userEvent.type(screen.getByRole('textbox'), 'How does rollback work?{Enter}')
  await screen.findByRole('button', { name: 'Good answer' })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const saved = async (): Promise<SavedFeedback[]> => (await handle(new Request('http://mock.local/api/feedback'))).json()
const button = (name: string) => screen.getByRole('button', { name })

it('saves a good rating with the question, answer, sources and model, and can take it back', async () => {
  await userEvent.click(button('Good answer'))
  expect(await screen.findByText('Thanks, your feedback was saved.')).toBeTruthy()
  expect(button('Good answer').getAttribute('aria-pressed')).toBe('true')
  expect(await saved()).toMatchObject([
    {
      id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      rating: 'up',
      reason: null,
      question: 'How does rollback work?',
      answer: expect.stringContaining('rollback'),
      sources: [{ documentId: 'doc-3', documentName: 'Deployment Guide.docx', location: { kind: 'page', value: '7' } }],
      model: 'Qwen3 4B',
    },
  ])
  await userEvent.click(button('Good answer'))
  await waitFor(async () => expect(await saved()).toEqual([]))
  expect(button('Good answer').getAttribute('aria-pressed')).toBe('false')
})

it('saves a bad rating at once, and then the reason in its place', async () => {
  await userEvent.click(button('Bad answer'))
  const form = within(await screen.findByRole('form', { name: 'What was wrong?' }))
  expect(await saved()).toMatchObject([{ rating: 'down', reason: null }])
  expect(form.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', true)

  await userEvent.click(form.getByRole('button', { name: 'Wrong source' }))
  await userEvent.type(form.getByRole('textbox'), ' Page 9 ')
  await userEvent.click(form.getByRole('button', { name: 'Send' }))
  await screen.findByText('Thanks, your feedback was saved.')
  expect(screen.queryByRole('form', { name: 'What was wrong?' })).toBeNull()
  expect(await saved()).toMatchObject([{ rating: 'down', reason: 'wrong_source', comment: 'Page 9' }])
})

it('keeps the rating when the user visits another screen, but not for a new answer', async () => {
  await userEvent.click(button('Good answer'))
  await screen.findByText(/^Thanks/)
  await userEvent.click(screen.getByRole('link', { name: /^Documents/ }))
  await userEvent.click(screen.getByRole('link', { name: 'How does rollback work?' }))
  expect(button('Good answer').getAttribute('aria-pressed')).toBe('true')

  await userEvent.click(button('Answer again'))
  await waitFor(() => expect(button('Good answer').getAttribute('aria-pressed')).toBe('false'))
  expect(await saved()).toHaveLength(1)
})

it('can take a rating back after the server lost it', async () => {
  await userEvent.click(button('Good answer'))
  await screen.findByText(/^Thanks/)
  handle = createMockApi(Date.now, 0)
  await userEvent.click(button('Good answer'))
  await waitFor(() => expect(button('Good answer').getAttribute('aria-pressed')).toBe('false'))
})

it('says so when saving fails, and does not show a rating', async () => {
  const working = handle
  handle = async (request) => (request.url.includes('/feedback') ? new Response(null, { status: 500 }) : working(request))
  await userEvent.click(button('Bad answer'))
  expect(await screen.findByText('That did not work. Try again.')).toBeTruthy()
  expect(button('Bad answer').getAttribute('aria-pressed')).toBe('false')
  expect(screen.queryByRole('form', { name: 'What was wrong?' })).toBeNull()
})
