// @vitest-environment jsdom
import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../../mock/handler'
import { App } from '../App'
import { PreferencesProvider } from '../preferences'

let handle: ReturnType<typeof createMockApi>
let person: { email: string }
let calls: string[]

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  localStorage.setItem('barbot.language', 'en')
  person = { email: 'dana@example.org' }
  calls = []
  handle = createMockApi(Date.now, 0, person)
  vi.stubGlobal('fetch', (url: string, { method = 'GET', headers, body }: RequestInit = {}) => {
    calls.push(`${method} ${url}`)
    return handle(new Request(new URL(url, 'http://mock.local'), { method, headers, body }))
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderAt(path: string, as = 'dana') {
  person.email = `${as}@example.org`
  return render(
    <PreferencesProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
}
const dialog = () => within(screen.getByRole('dialog'))
const row = async (email: string) => within((await within(await screen.findByRole('table', { name: 'Members' })).findByText(email)).closest('tr')!)
/** Something that another person does at the same time. */
async function meanwhile(as: string, method: string, path: string, body?: object) {
  const me = person.email
  person.email = `${as}@example.org`
  const response = handle(new Request(`http://mock.local/api${path}`, { method, body: body && JSON.stringify(body) }))
  await response
  person.email = me
  expect((await response).ok).toBe(true)
}

it('shows the members with their roles', async () => {
  renderAt('/members')
  expect((await row('dana@example.org')).getByText('(you)')).toBeTruthy()
  expect((await row('maya@example.org')).getByText('Has not logged in yet')).toBeTruthy()
  expect(screen.getByLabelText('Role of Omer Katz')).toHaveProperty('value', 'admin')
  expect(screen.getByRole('link', { name: 'Members' })).toBeTruthy()
})

it('adds a member, but not the same address twice', async () => {
  renderAt('/members')
  await screen.findByText('omer@example.org')
  await userEvent.click(screen.getByRole('button', { name: 'Add member' }))
  const email = dialog().getByLabelText('Email address they log in with')
  await userEvent.type(email, 'OMER@example.org')
  await userEvent.click(dialog().getByRole('button', { name: 'Add' }))
  expect((await dialog().findByRole('alert')).textContent).toMatch('already a member')

  await userEvent.clear(email)
  await userEvent.type(email, 'gil@example.org')
  await userEvent.selectOptions(dialog().getByRole('combobox'), 'Editor')
  await userEvent.click(dialog().getByRole('button', { name: 'Add' }))
  expect((await row('gil@example.org')).getByRole('combobox')).toHaveProperty('value', 'editor')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('changes a role only after a confirmation', async () => {
  renderAt('/members')
  const role = await screen.findByLabelText('Role of Yossi Mizrahi')
  await userEvent.selectOptions(role, 'Editor')
  await userEvent.click(dialog().getByRole('button', { name: 'Cancel' }))
  expect(role).toHaveProperty('value', 'member')
  expect(calls.some((call) => call.startsWith('PATCH'))).toBe(false)

  await userEvent.selectOptions(role, 'Editor')
  await userEvent.click(dialog().getByRole('button', { name: 'Change role' }))
  await waitFor(() => expect(role).toHaveProperty('value', 'editor'))
})

it('removes a member after a confirmation', async () => {
  renderAt('/members')
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Yossi Mizrahi' }))
  await userEvent.click(dialog().getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(screen.queryByText('yossi@example.org')).toBeNull())
})

it('always keeps one Owner', async () => {
  renderAt('/members')
  const dana = await row('dana@example.org')
  expect(dana.getByText(/the only Owner/)).toBeTruthy()
  expect(dana.queryByRole('combobox')).toBeNull()
  expect(dana.queryByRole('button')).toBeNull()

  await userEvent.selectOptions(screen.getByLabelText('Role of Omer Katz'), 'Owner')
  await userEvent.click(dialog().getByRole('button', { name: 'Change role' }))
  expect(await dana.findByRole('combobox')).toBeTruthy()

  // Omer steps down before this page knows it.
  await userEvent.click(dana.getByRole('button'))
  await meanwhile('omer', 'PATCH', '/members/mem-2', { role: 'admin' })
  await userEvent.click(dialog().getByRole('button', { name: 'Remove' }))
  expect((await dialog().findByRole('alert')).textContent).toMatch('the only Owner')
})

it('does not let an Admin make, change or remove an Owner', async () => {
  renderAt('/members', 'omer')
  const role = await screen.findByLabelText('Role of Yossi Mizrahi')
  expect(within(role).queryByRole('option', { name: 'Owner' })).toBeNull()
  const dana = await row('dana@example.org')
  expect(dana.getByText('Owner')).toBeTruthy()
  expect(dana.queryByRole('combobox')).toBeNull()
  expect(dana.queryByRole('button')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Add member' }))
  expect(dialog().queryByRole('option', { name: 'Owner' })).toBeNull()
})

it('follows a change of your own role at once', async () => {
  renderAt('/members', 'omer')
  await userEvent.selectOptions(await screen.findByLabelText('Role of Omer Katz'), 'Member')
  expect(dialog().getByText(/your own role/)).toBeTruthy()
  await userEvent.click(dialog().getByRole('button', { name: 'Change role' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Add member' })).toBeNull())
  expect(screen.queryByRole('combobox')).toBeNull()
})

it('hides from a Member what only others may do', async () => {
  renderAt('/documents', 'yossi')
  await screen.findByText('API Notes.md')
  for (const name of [/^Upload/, /^Remove/, /^Replace/, /^Retry/, /^Choose collections/]) {
    expect(screen.queryByRole('button', { name })).toBeNull()
  }
  expect(screen.queryByText('Drop files here')).toBeNull()
  expect(screen.getByRole('link', { name: 'Download API Notes.md' })).toBeTruthy()
  expect(await screen.findByRole('img', { name: /^Model: / })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Model: / })).toBeNull()

  const drop = createEvent.drop(screen.getByText('API Notes.md'), {
    dataTransfer: { types: ['Files'], files: [new File(['x'], 'x.md')] },
  })
  fireEvent(screen.getByText('API Notes.md'), drop)
  expect(drop.defaultPrevented).toBe(true)
  expect(screen.queryByRole('list', { name: 'Uploads' })).toBeNull()

  await userEvent.click(screen.getByRole('link', { name: /^Collections/ }))
  await screen.findByRole('heading', { name: 'Security' })
  for (const name of ['New collection', 'Edit Security', 'Delete Security']) {
    expect(screen.queryByRole('button', { name })).toBeNull()
  }
})

it('lets an Editor change documents, but not collections', async () => {
  renderAt('/documents?collection=col-2', 'noa')
  await screen.findByRole('button', { name: 'Remove דרישות אבטחה.pdf' })
  expect(screen.getByRole('button', { name: 'Upload files' })).toBeTruthy()
  // The file would not go into the collection, so the page must not say so.
  expect(screen.getByText('Drop files here')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Choose collections/ })).toBeNull()
})

it('explains a refusal, and hides the button, when the role changed meanwhile', async () => {
  renderAt('/collections', 'omer')
  await userEvent.click(await screen.findByRole('button', { name: 'Delete Security' }))
  await meanwhile('dana', 'PATCH', '/members/mem-2', { role: 'member' })
  await userEvent.click(dialog().getByRole('button', { name: 'Delete' }))
  expect((await dialog().findByRole('alert')).textContent).toMatch('Your role does not allow this')
  await waitFor(() => expect(screen.queryByRole('button', { name: 'New collection' })).toBeNull())
  expect(screen.getByRole('heading', { name: 'Security' })).toBeTruthy()
})

it('shows no documents to someone without a workspace, and says what to do', async () => {
  renderAt('/documents', 'gil')
  expect(await screen.findByRole('heading', { name: 'You do not belong to a workspace yet' })).toBeTruthy()
  expect(screen.getByText('gil@example.org')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Log out' })).toBeTruthy()
  expect(screen.queryByRole('navigation')).toBeNull()

  await meanwhile('dana', 'POST', '/members', { email: 'gil@example.org', role: 'member' })
  expect(await screen.findByText('API Notes.md', undefined, { timeout: 8000 })).toBeTruthy()
}, 12_000)

it('changes nothing with a server that has no roles', async () => {
  const withRoles = handle
  handle = async (request) => {
    const response = await withRoles(request)
    if (!request.url.endsWith('/api/me')) return response
    const { role: _, ...me } = await response.json()
    return Response.json(me)
  }
  renderAt('/members')
  expect(await screen.findByText(/does not support members and roles yet/)).toBeTruthy()
  expect(screen.queryByRole('link', { name: 'Members' })).toBeNull()
  expect(calls).not.toContain('GET /api/members')
  await userEvent.click(screen.getByRole('link', { name: /^Documents/ }))
  expect(await screen.findByRole('button', { name: 'Upload files' })).toBeTruthy()
})
