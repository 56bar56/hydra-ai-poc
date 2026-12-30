// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { PreferencesProvider } from '../preferences'
import { AnswerText } from './AnswerText'

afterEach(cleanup)

const show = (text: string) =>
  render(
    <PreferencesProvider>
      <AnswerText text={text} citations={[]} activeNumber={null} onCite={() => {}} />
    </PreferencesProvider>,
  ).container
const together = (text: string) => [...show(text).querySelectorAll('bdi')].map((item) => [item.dir, item.textContent])

it('keeps signs with their number, also beside a source, in bold and in a table', () => {
  expect(together('הערך הוא -0.67*** [1], ואחריו **-7.1** ו-5')).toEqual([['ltr', '-0.67***'], ['ltr', '-7.1']])
  expect(together('| ענף | ערך |\n|---|---|\n| בינוי | -0.84 |')).toEqual([['ltr', '-0.84']])
})

it('does not change the text, or code', () => {
  expect(show('הערך הוא -0.67*** [1].').textContent).toBe('הערך הוא -0.67*** [1].')
  expect(together('הפקודה `x = -5` בשנת 2023-2025')).toEqual([])
})
