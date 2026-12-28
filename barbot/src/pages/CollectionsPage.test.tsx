// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../../mock/handler'
import { App } from '../App'
import { PreferencesProvider } from '../preferences'

function renderAt(path: string) {
  render(
    <PreferencesProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
}

let handle: ReturnType<typeof createMockApi>

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  localStorage.setItem('barbot.language', 'en')
  handle = createMockApi()
  vi.stubGlobal('fetch', (url: string, { method, headers, body }: RequestInit = {}) =>
    handle(new Request(new URL(url, 'http://mock.local'), { method, headers, body })),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const dialog = () => within(screen.getByRole('dialog'))
const card = async (name: string) => within((await screen.findByRole('heading', { name })).closest('li')!)

it('creates a collection, but not twice with the same name', async () => {
  renderAt('/collections')
  await screen.findByRole('heading', { name: 'Security' })
  await userEvent.click(screen.getByRole('button', { name: 'New collection' }))
  expect(dialog().getByRole('button', { name: 'Create' })).toHaveProperty('disabled', true)

  await userEvent.type(dialog().getByLabelText('Collection name'), ' security ')
  await userEvent.click(dialog().getByRole('button', { name: 'Create' }))
  expect((await dialog().findByRole('alert')).textContent).toMatch('already a collection')

  await userEvent.clear(dialog().getByLabelText('Collection name'))
  await userEvent.type(dialog().getByLabelText('Collection name'), 'נהלי HR')
  await userEvent.click(dialog().getByRole('button', { name: 'Create' }))
  expect((await card('נהלי HR')).getByText('0 documents')).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('edits a collection and keeps its documents', async () => {
  renderAt('/collections')
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Security' }))
  await userEvent.type(dialog().getByLabelText('Collection name'), ' team')
  await userEvent.type(dialog().getByLabelText('Description (optional)'), 'Audits')
  await userEvent.click(dialog().getByRole('button', { name: 'Save' }))
  const edited = await card('Security team')
  expect(edited.getByText('Audits')).toBeTruthy()
  expect(edited.getByText('2 documents')).toBeTruthy()
})

it('deletes a collection after confirmation, but not its documents', async () => {
  renderAt('/collections')
  await userEvent.click(await screen.findByRole('button', { name: 'Delete Security' }))
  await userEvent.click(dialog().getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Security' })).toBeNull())
  await userEvent.click(screen.getByRole('link', { name: /^Documents/ }))
  expect(await screen.findByRole('link', { name: 'דרישות אבטחה.pdf' })).toBeTruthy()
})

it('opens the documents of one collection, and shows all of them again', async () => {
  renderAt('/collections')
  await userEvent.click(await screen.findByRole('link', { name: 'Show the documents in Security' }))
  expect(await screen.findByRole('link', { name: 'דרישות אבטחה.pdf' })).toBeTruthy()
  expect(screen.queryByText('API Notes.md')).toBeNull()

  await userEvent.selectOptions(screen.getByLabelText('Collection'), 'All collections')
  expect(screen.getByRole('link', { name: 'API Notes.md' })).toBeTruthy()
})

it('puts a document in several collections and takes it out again', async () => {
  renderAt('/documents')
  const row = async () => within((await screen.findByRole('link', { name: 'API Notes.md' })).closest('tr')!)
  const open = async () =>
    userEvent.click(await screen.findByRole('button', { name: 'Choose collections for API Notes.md' }))

  await open()
  expect(dialog().getByLabelText('צוות Hydra')).toHaveProperty('checked', true)
  await userEvent.click(dialog().getByLabelText('Security'))
  await userEvent.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(async () => expect((await row()).getAllByRole('listitem')).toHaveLength(2))

  await open()
  await userEvent.click(dialog().getByLabelText('Security'))
  await userEvent.click(dialog().getByLabelText('צוות Hydra'))
  await userEvent.click(dialog().getByRole('button', { name: 'Save' }))
  await waitFor(async () => expect((await row()).queryByRole('listitem')).toBeNull())
})

it('keeps the choices open when saving fails', async () => {
  renderAt('/documents/doc-5')
  await userEvent.click(await screen.findByRole('button', { name: 'Choose collections' }))
  await userEvent.click(dialog().getByLabelText('Security'))
  const working = handle
  handle = async (request) => (request.method === 'PUT' ? new Response(null, { status: 500 }) : working(request))
  await userEvent.click(dialog().getByRole('button', { name: 'Save' }))
  expect((await dialog().findByRole('alert')).textContent).toBe('That did not work. Try again.')
  expect(dialog().getByLabelText('Security')).toHaveProperty('checked', true)
})

it('still shows the documents when the server has no collections API', async () => {
  const working = handle
  handle = async (request) => (request.url.includes('/collections') ? new Response(null, { status: 404 }) : working(request))
  renderAt('/collections')
  expect((await screen.findByRole('alert')).textContent).toMatch('may not support collections yet')
  await userEvent.click(screen.getByRole('link', { name: /^Documents/ }))
  expect(await screen.findByRole('link', { name: 'API Notes.md' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Choose collections/ })).toBeNull()
  expect(screen.queryByLabelText('Collection')).toBeNull()
})
