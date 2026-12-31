// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../mock/handler'
import type { Me } from './api/types'
import { App } from './App'
import { browser } from './browser'
import { PreferencesProvider } from './preferences'

const dana: Me = { id: 'p-1', name: 'דנה לוי', email: 'dana@example.org', canLogOut: true }
/** Who is logged in. null means that every call is refused. */
let person: Me | null
let calls: string[]

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  localStorage.clear()
  localStorage.setItem('barbot.language', 'en')
  person = dana
  calls = []
  const handle = createMockApi(Date.now, 0)
  vi.stubGlobal('fetch', async (url: string, { method = 'GET', headers, body }: RequestInit = {}) => {
    calls.push(`${method} ${url}`)
    if (!person) return new Response(null, { status: 401 })
    if (url === '/api/me') return Response.json(person)
    return handle(new Request(new URL(url, 'http://mock.local'), { method, headers, body }))
  })
  for (const name of ['go', 'open', 'reload', 'close'] as const) vi.spyOn(browser, name).mockReturnValue(null as never)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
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
const ask = (question: string) => userEvent.type(screen.getByRole('textbox'), `${question}{Enter}`)
const slow = { timeout: 5000 } // it asks every 3 seconds

it('shows who is logged in, and logs out in both places', async () => {
  renderAt()
  expect(await screen.findByText('דנה לוי')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
  await waitFor(() => expect(browser.go).toHaveBeenCalledWith('/oauth2/sign_out?rd=%2F'))
  expect(calls).toContain('POST /api/logout')
})

it('has no way out where there is no login', async () => {
  person = { id: 'local', name: 'Local user', email: null, canLogOut: false }
  renderAt()
  await screen.findByRole('link', { name: /^Documents\s*6/ })
  expect(screen.queryByText('Local user')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull()
})

it('asks for a new login when it has ended, and keeps the chat', async () => {
  renderAt()
  await screen.findByText('דנה לוי')
  await ask('How does rollback work?')
  await screen.findByRole('button', { name: 'Source 1: Deployment Guide.docx' })

  person = null
  await ask('And then?')
  await userEvent.click(await screen.findByRole('button', { name: 'Log in' }))
  expect(browser.open).toHaveBeenCalledWith('/oauth2/start?rd=%2Flogged-in')

  person = dana
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Please log in again' })).toBeNull(), slow)
  expect(screen.getByRole('button', { name: 'Source 1: Deployment Guide.docx' })).toBeTruthy()
  expect(browser.reload).not.toHaveBeenCalled()
}, 10_000)

it('starts from the beginning when another person logs in', async () => {
  renderAt()
  await screen.findByText('דנה לוי')
  person = null
  await ask('Anything?')
  await screen.findByRole('dialog', { name: 'Please log in again' })
  person = { ...dana, id: 'p-2', name: 'Omer' }
  await waitFor(() => expect(browser.reload).toHaveBeenCalled(), slow)
  expect(screen.getByRole('dialog', { name: 'Please log in again' })).toBeTruthy()
}, 10_000)

it('ends the login tab without loading anything', async () => {
  renderAt('/logged-in')
  expect(screen.getByRole('heading', { name: 'You are logged in' })).toBeTruthy()
  expect(browser.close).toHaveBeenCalled()
  expect(calls).toEqual([])
})
