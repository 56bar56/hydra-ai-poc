// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { TextPart } from '../highlight'
import { PassageText } from './PassageText'

afterEach(cleanup)

const html = (parts: string | TextPart[]) => render(<PassageText parts={parts} />).container
const split = (...texts: string[]) => texts.map((text, index) => ({ text, isMatch: index % 2 === 1 }))

it('keeps signs with their number, without changing the text', () => {
  const text = 'השפעה | -0.67*** | 0.12 | (-2015)\nשנים 2023-2025'
  const shown = html(text)
  expect([...shown.querySelectorAll('bdi')].map((item) => [item.dir, item.textContent])).toEqual([['ltr', '-0.67***'], ['ltr', '-2015']])
  expect(shown.textContent).toBe(text)
})

it('marks a quote around whole numbers', () => {
  const shown = html(split('הירידה היא ', '-7.1 אחוז ו-', '3 נקודות'))
  expect(shown.innerHTML).toBe('הירידה היא <mark><bdi dir="ltr">-7.1</bdi> אחוז ו-</mark>3 נקודות')
})

it('keeps a number together when a mark covers only a part of it', () => {
  const shown = html(split('ערך -0.', '67', '*** ועוד ', '-5', ''))
  expect(shown.innerHTML).toBe('ערך <bdi dir="ltr">-0.<mark>67</mark>***</bdi> ועוד <mark><bdi dir="ltr">-5</bdi></mark>')
})

it('shows text without such numbers as it is', () => {
  expect(html('שנת 2023, טלפון 03-1234567').innerHTML).toBe('שנת 2023, טלפון 03-1234567')
  expect(html('').innerHTML).toBe('')
})
