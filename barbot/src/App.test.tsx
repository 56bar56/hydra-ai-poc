// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { PreferencesProvider } from './preferences'

const responses: Record<string, unknown> = {
  '/api/documents': [{ id: '1' }, { id: '2' }],
  '/api/usage': { usedTokens: 742_000, limitTokens: 1_000_000 },
  '/api/storage': { usedBytes: 0, totalBytes: 1024 ** 3 },
}

function renderApp() {
  return render(
    <PreferencesProvider>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', async (url: string) => Response.json(responses[url]))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('starts in Hebrew, switches to English and remembers the choice', async () => {
  const { unmount } = renderApp()
  expect(document.documentElement.dir).toBe('rtl')
  expect(screen.getByRole('link', { name: 'שיחה חדשה' })).toBeTruthy()

  await userEvent.click(screen.getByRole('button', { name: 'Switch to English' }))
  expect(document.documentElement).toMatchObject({ dir: 'ltr', lang: 'en' })

  unmount()
  renderApp()
  expect(screen.getByRole('link', { name: 'New chat' })).toBeTruthy()
})

it('shows data from the API', async () => {
  renderApp()
  expect(await screen.findByText('742K / 1M')).toBeTruthy()
  expect(await screen.findByRole('link', { name: /מסמכים\s*2/ })).toBeTruthy()
})

it('says so when the API is down', async () => {
  vi.stubGlobal('fetch', async () => new Response(null, { status: 500 }))
  renderApp()
  expect(await screen.findAllByText('לא זמין')).toHaveLength(2)
})
