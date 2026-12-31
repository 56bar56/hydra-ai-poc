// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMockApi } from '../../mock/handler'
import { App } from '../App'
import { PreferencesProvider } from '../preferences'

beforeEach(async () => {
  localStorage.setItem('barbot.language', 'en')
  // jsdom cannot open dialogs.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  const handle = createMockApi()
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    handle(new Request(new URL(url, 'http://mock.local'), { method: init?.method, body: init?.body })),
  )
  render(
    <PreferencesProvider>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </PreferencesProvider>,
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Model: Qwen3 4B. Click to change' }))
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

const pick = (name: string) => userEvent.click(screen.getByRole('radio', { name }))
const connect = () => userEvent.click(screen.getByRole('button', { name: 'Connect' }))
const connectButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' })

it('asks for a key and warns before it connects to an online model', async () => {
  expect(screen.queryByLabelText(/API key/)).toBeNull()
  await pick('Claude')
  expect(screen.getByText(/will be sent over the internet/)).toBeTruthy()
  expect(connectButton().disabled).toBe(true)

  const key = screen.getByLabelText<HTMLInputElement>('API key for Claude')
  expect(key.type).toBe('password')
  await userEvent.type(key, 'wrong')
  await connect()
  expect((await screen.findByRole('alert')).textContent).toContain('did not accept the API key')

  await userEvent.clear(key)
  await userEvent.type(key, 'good')
  await connect()
  expect(await screen.findByRole('button', { name: 'Model: Claude. Click to change' })).toBeTruthy()
  expect(screen.queryByRole('radio')).toBeNull()
  expect(JSON.stringify(localStorage)).not.toContain('good')
})

it('keeps the model when a local one does not answer', async () => {
  await pick('Offline model')
  await connect()
  expect((await screen.findByRole('alert')).textContent).toContain('its address in agent.config.json')
  expect(screen.getByRole('button', { name: 'Model: Qwen3 4B. Click to change' })).toBeTruthy()
})

it('forgets the typed key when another model is picked', async () => {
  await pick('Claude')
  await userEvent.type(screen.getByLabelText('API key for Claude'), 'secret')
  await pick('Qwen3 4B')
  await pick('Claude')
  expect(screen.getByLabelText<HTMLInputElement>('API key for Claude').value).toBe('')
})
