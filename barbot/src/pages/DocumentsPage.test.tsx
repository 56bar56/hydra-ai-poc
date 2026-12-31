// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../../mock/handler'
import { api, ApiError } from '../api/client'
import type { KnowledgeDocument } from '../api/types'
import { App } from '../App'
import { PreferencesProvider } from '../preferences'

function renderDocuments() {
  render(
    <PreferencesProvider>
      <MemoryRouter initialEntries={['/documents']}>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
}

beforeEach(() => {
  localStorage.setItem('barbot.language', 'en')
  const handle = createMockApi()
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    handle(new Request(new URL(url, 'http://mock.local'), { method: init?.method })),
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const uploaded: KnowledgeDocument = {
  id: 'new', name: 'new.pdf', type: 'pdf', sizeBytes: 1, status: 'processing', error: null, uploadedAt: '2026-12-27T12:00:00Z',
}

it('filters the list', async () => {
  renderDocuments()
  await userEvent.type(await screen.findByLabelText('Search by name'), 'guide')
  expect(screen.getByRole('link', { name: 'Deployment Guide.docx' })).toBeTruthy()
  expect(screen.queryByText('API Notes.md')).toBeNull()

  await userEvent.selectOptions(screen.getByLabelText('Status'), 'failed')
  expect(screen.getByText('No matching documents.')).toBeTruthy()
})

it('refuses bad files without sending them and uploads the good one', async () => {
  const send = vi.spyOn(api, 'uploadDocument').mockResolvedValue({ accepted: [uploaded], rejected: [] })
  renderDocuments()
  await screen.findByRole('table')
  const huge = new File(['x'], 'huge.pdf')
  Object.defineProperty(huge, 'size', { value: 51 * 1024 * 1024 })
  await userEvent.setup({ applyAccept: false }).upload(screen.getByLabelText('Upload files', { selector: 'input' }), [
    new File(['x'], 'new.pdf'), new File(['x'], 'app.exe'), huge,
  ])

  expect(await screen.findByText('This file type is not supported.')).toBeTruthy()
  expect(screen.getByText('The file is larger than 50 MB.')).toBeTruthy()
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull())
  expect(send).toHaveBeenCalledTimes(1)
})

it('lets the user retry an interrupted upload', async () => {
  const send = vi.spyOn(api, 'uploadDocument')
    .mockRejectedValueOnce(new ApiError(0))
    .mockResolvedValueOnce({ accepted: [uploaded], rejected: [] })
  renderDocuments()
  await screen.findByRole('table')
  await userEvent.upload(screen.getByLabelText('Upload files', { selector: 'input' }), new File(['x'], 'new.pdf'))
  await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Uploads' })).toBeNull())
  expect(send).toHaveBeenCalledTimes(2)
})

it('uploads at most three files at a time', async () => {
  const finish: (() => void)[] = []
  const send = vi.spyOn(api, 'uploadDocument').mockImplementation(
    () => new Promise((resolve) => finish.push(() => resolve({ accepted: [], rejected: [] }))),
  )
  renderDocuments()
  await screen.findByRole('table')
  const files = [1, 2, 3, 4].map((n) => new File(['x'], `${n}.md`))
  await userEvent.upload(screen.getByLabelText('Upload files', { selector: 'input' }), files)
  expect(send).toHaveBeenCalledTimes(3)
  finish[0]()
  await waitFor(() => expect(send).toHaveBeenCalledTimes(4))
})

it('retries failed processing', async () => {
  renderDocuments()
  await userEvent.click(await screen.findByRole('button', { name: 'Retry מדיניות סיסמאות.pdf' }))
  expect(await screen.findByText('5 ready · 1 processing · 0 failed')).toBeTruthy()
})

it('shows the extracted text with its location', async () => {
  renderDocuments()
  await userEvent.click(await screen.findByRole('link', { name: 'Deployment Guide.docx' }))
  expect(await screen.findByText(/automatic rollback/)).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Page 7' })).toBeTruthy()
})

it('downloads the original, and explains when it is gone', async () => {
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  renderDocuments()
  const link = await screen.findByRole('link', { name: 'Download API Notes.md' })
  await userEvent.click(link)
  await waitFor(() => expect(clicked).toHaveBeenCalledOnce())
  expect(screen.queryByRole('alert')).toBeNull()

  vi.stubGlobal('fetch', async () => new Response(null, { status: 410 }))
  await userEvent.click(link)
  expect((await screen.findByRole('alert')).textContent).toBe(
    'The original file is no longer available. Delete the document and upload it again.',
  )
  expect(clicked).toHaveBeenCalledOnce()
})

it('removes a file only after confirmation', async () => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  renderDocuments()
  const removeButton = { name: 'Remove API Notes.md' }
  await userEvent.click(await screen.findByRole('button', removeButton))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('link', { name: 'API Notes.md' })).toBeTruthy()

  await userEvent.click(screen.getByRole('button', removeButton))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(screen.queryByRole('link', { name: 'API Notes.md' })).toBeNull())
  expect(screen.queryByRole('dialog')).toBeNull()
})
