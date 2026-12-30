// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../../mock/handler'
import type { DocumentWarning, KnowledgeDocument } from '../api/types'
import { App } from '../App'
import { PreferencesProvider } from '../preferences'
import { DocumentWarnings } from './DocumentWarnings'

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('barbot.language', 'en')
  const handle = createMockApi()
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    handle(new Request(new URL(url, 'http://mock.local'), { method: init?.method, body: init?.body })),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const open = (path: string) =>
  render(
    <PreferencesProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
const show = (warnings: Partial<DocumentWarning>[] | undefined, status: KnowledgeDocument['status'] = 'ready') =>
  render(
    <PreferencesProvider>
      <DocumentWarnings document={{ status, warnings } as KnowledgeDocument} />
    </PreferencesProvider>,
  ).container.textContent

it('shows in the list which pages and slides have pictures that were not read, and that the document is ready', async () => {
  open('/documents')
  const row = within((await screen.findByText('דרישות אבטחה.pdf')).closest('tr')!)
  expect(row.getByText(/Pictures that were not read/).textContent).toBe('Pictures that were not read: 12 · Pages 1–5, 8–11')
  expect(row.getByText('Ready')).toBeTruthy()
  const slides = within(screen.getByText('סקירת ארכיטקטורה.pptx').closest('tr')!)
  expect(slides.getByText(/Pictures that/).textContent).toBe('Pictures that were not read: 1 · Slide 14')
  expect(screen.getAllByText(/Pictures that/)).toHaveLength(2)
})

it('explains on the page of the document what it means', async () => {
  localStorage.setItem('barbot.language', 'he')
  open('/documents/doc-2')
  expect((await screen.findByText(/תמונות שלא נקראו/)).textContent).toBe('תמונות שלא נקראו: 12 · עמודים 1–5, 8–11')
  expect(screen.getByText(/האפליקציה קוראת רק טקסט/)).toBeTruthy()
})

it('shows the other warnings in the same place', () => {
  const locations = ['Intro', 'Method', 'Results', 'End'].map((value) => ({ kind: 'section' as const, value }))
  expect(show([{ code: 'unread_pictures', count: 5, locations }])).toBe('Pictures that were not read: 5 · Sections Intro, Method, Results and 1 more')
  cleanup()
  expect(show([{ code: 'unread_pictures', count: 2, locations: [] }])).toBe('Pictures that were not read: 2')
  cleanup()
  expect(show([{ code: 'formulas_left_out', count: 3, locations: [] }, { code: 'other', message: 'An old note', locations: [] }])).toBe(
    'Formulas without a saved value, not read: 3An old note',
  )
})

it('shows nothing without warnings, with an older server, or before the document is ready', () => {
  expect(show([])).toBe('')
  expect(show(undefined)).toBe('')
  expect(show([{ code: 'encoding_guessed', count: 1, locations: [] }], 'processing')).toBe('')
})
