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

let time: number
let handle: ReturnType<typeof createMockApi>

/** Replaces XMLHttpRequest. Node cannot parse a form with jsdom's File, so the mock gets the form as it is. */
async function send(path: string, field: string, file: File) {
  const form = new FormData()
  form.append(field, file)
  const request = new Request(`http://mock.local/api${path}`, { method: 'POST' })
  const response = await handle(Object.assign(request, { formData: async () => form }))
  if (response.status !== 202) throw new ApiError(response.status)
  return response.json()
}

function renderAt(path: string) {
  render(
    <PreferencesProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
}

beforeEach(() => {
  localStorage.setItem('barbot.language', 'en')
  time = Date.parse('2026-12-28T12:00:00Z')
  handle = createMockApi(() => time)
  vi.stubGlobal('fetch', (url: string, { method, headers, body }: RequestInit = {}) =>
    handle(new Request(new URL(url, 'http://mock.local'), { method, headers, body })),
  )
  vi.spyOn(api, 'uploadDocument').mockImplementation((file) => send('/documents', 'files', file))
  vi.spyOn(api, 'replaceDocument').mockImplementation((id, file) => send(`/documents/${id}/replacement`, 'file', file))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const slow = { timeout: 4000 } // the list is polled every 1.5 seconds
const uploads = () => within(screen.getByRole('list', { name: 'Uploads' }))
const choose = async (label: string, file: File) =>
  userEvent.upload(await screen.findByLabelText(label, { selector: 'input' }), file)
const replaceGuide = 'Replace Deployment Guide.docx with a new version'

it('asks before replacing, and keeps the old version until the new one is ready', async () => {
  renderAt('/documents')
  await choose(replaceGuide, new File(['new'], 'Guide 2.docx'))
  expect(api.replaceDocument).not.toHaveBeenCalled()
  await userEvent.click(uploads().getByRole('button', { name: 'Replace' }))

  expect(await screen.findByText(/A new version is processing/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Deployment Guide.docx' })).toBeTruthy()
  expect(screen.queryByLabelText(replaceGuide)).toBeNull()

  time += 4000
  expect(await screen.findByRole('link', { name: 'Guide 2.docx' }, slow)).toBeTruthy()
  expect(screen.getByText('Version 2')).toBeTruthy()
  expect(screen.queryByText('Deployment Guide.docx')).toBeNull()
  expect(screen.queryByText(/A new version is processing/)).toBeNull()
})

it('keeps using the old version when the new one fails, and lets the user hide the error', async () => {
  renderAt('/documents/doc-3')
  await choose(replaceGuide, new File(['new'], 'fail.docx'))
  await userEvent.click(uploads().getByRole('button', { name: 'Replace' }))
  await screen.findByText(/A new version is processing/)
  time += 4000
  expect(await screen.findByText(/The new version failed.*cannot be read/, {}, slow)).toBeTruthy()
  expect(screen.getByText(/automatic rollback/)).toBeTruthy()

  await userEvent.click(screen.getByRole('button', { name: 'Hide the error for Deployment Guide.docx' }))
  await waitFor(() => expect(screen.queryByText(/The new version failed/)).toBeNull())
})

it('asks what to do with an upload that has the name of an existing document', async () => {
  renderAt('/documents')
  await screen.findByRole('table')
  const upload = () => choose('Upload files', new File(['x'], 'api notes.md'))

  await upload()
  expect(uploads().getByText(/already a document with this name/)).toBeTruthy()
  await userEvent.click(uploads().getByRole('button', { name: 'Dismiss api notes.md' }))
  expect(api.uploadDocument).not.toHaveBeenCalled()

  await upload()
  await userEvent.click(uploads().getByRole('button', { name: 'Keep both' }))
  await waitFor(() => expect(api.uploadDocument).toHaveBeenCalledTimes(1))
  expect(api.replaceDocument).not.toHaveBeenCalled()
  const table = within(screen.getByRole('table'))
  expect(await table.findByText('api notes.md')).toBeTruthy()
  expect(table.getByText('API Notes.md')).toBeTruthy()
})

it.each([
  [409, 'This file is the same as the current version, so nothing was replaced.'],
  [404, 'The document was removed. You can upload the file as a new document.'],
])('explains why a replacement was refused with %i', async (status, message) => {
  vi.mocked(api.replaceDocument).mockRejectedValue(new ApiError(status))
  renderAt('/documents')
  await choose(replaceGuide, new File(['x'], 'same.docx'))
  await userEvent.click(uploads().getByRole('button', { name: 'Replace' }))
  expect((await uploads().findByRole('alert')).textContent).toBe(message)
})

it('works as before when the server cannot replace documents', async () => {
  const working = handle
  handle = async (request) => {
    const response = await working(request)
    if (request.method !== 'GET' || !request.url.endsWith('/documents')) return response
    const documents = (await response.json()) as KnowledgeDocument[]
    return Response.json(documents.map(({ version, versionUploadedAt, replacement, ...rest }) => rest))
  }
  renderAt('/documents')
  await screen.findByRole('table')
  expect(screen.queryByRole('button', { name: /with a new version/ })).toBeNull()
  await choose('Upload files', new File(['x'], 'API Notes.md'))
  await waitFor(() => expect(api.uploadDocument).toHaveBeenCalledTimes(1))
})
