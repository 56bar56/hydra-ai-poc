// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PreferencesProvider } from '../preferences'
import { Brand } from './Brand'
import { Working } from './Working'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  // jsdom has no canvas, and the surprise must also work without one.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
  localStorage.setItem('barbot.language', 'en')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const logo = () => screen.getByRole('button', { name: 'MAZAL AI' })

it('opens the surprise only after two quick clicks', () => {
  render(<PreferencesProvider><Brand /></PreferencesProvider>)
  fireEvent.click(logo())
  wait(800)
  fireEvent.click(logo())
  expect(screen.queryByRole('dialog')).toBeNull()
  wait(200)
  fireEvent.click(logo())
  expect(screen.getByRole('dialog', { name: 'Your mazal today' })).toBeTruthy()
})

it('measures the luck, remembers the record and goes back to work', () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.8)
  render(<PreferencesProvider><Brand /></PreferencesProvider>)
  fireEvent.click(logo())
  fireEvent.click(logo())
  wait(4000)
  expect(screen.getByText('80%')).toBeTruthy()
  expect(screen.getByText('A strong day. Ask for that raise.')).toBeTruthy()

  random.mockReturnValue(0.1)
  fireEvent.click(screen.getByRole('button', { name: 'Spin again' }))
  wait(2000)
  expect(screen.getByText('Oy. Stay away from production today.')).toBeTruthy()
  expect(screen.getByText(/^Best on this computer: 80%/)).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Back to work' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('says something new while the user waits, and how long it takes', () => {
  render(<PreferencesProvider><Working /></PreferencesProvider>)
  expect(screen.getByText('Searching your documents…')).toBeTruthy()
  wait(3000)
  expect(screen.getByText('Connecting the stars…')).toBeTruthy()
  wait(3000)
  expect(screen.getByText('Cooking up an answer…')).toBeTruthy()
  expect(screen.getByText('6s')).toBeTruthy()
})
