import { expect, it } from 'vitest'
import { excerpt } from './highlight'

const marked = (text: string, query: string) =>
  excerpt(text, query).filter(({ isMatch }) => isMatch).map(({ text }) => text)
const shown = (text: string, query: string) => excerpt(text, query).map(({ text }) => text).join('')

it('marks whole words that start with a word of the query', () => {
  expect(marked('Rollbacks are quick. A rollback plan.', 'rollback')).toEqual(['Rollbacks', 'rollback'])
  expect(marked('He can help the team', 'he')).toEqual(['He'])
  expect(marked('scrollback', 'rollback')).toEqual([])
})

it('marks Hebrew words with prefixes', () => {
  expect(marked('החופשה נקבעת לפי הנוהל, ובחופשה ארוכה', 'חופשה')).toEqual(['החופשה', 'ובחופשה'])
})

it('ignores common words, and characters with a special meaning', () => {
  expect(marked('What is the plan for the trip?', 'what is the plan')).toEqual(['plan'])
  expect(marked('Cost (total): 5', '(total).* [')).toEqual(['total'])
  expect(marked('any text', '?!')).toEqual([])
})

it('shows the part of a long text that has the match, without losing or adding words', () => {
  const text = `${'before '.repeat(100)}the needle is here ${'after '.repeat(100)}`
  const result = shown(text, 'needle')
  expect(result).toContain('the needle is here')
  expect(result.length).toBeLessThan(330)
  expect(result).toMatch(/^…before .* after…$/)
  expect(shown(text, 'missing')).toMatch(/^before .*before…$/)
  expect(shown('x'.repeat(1000), 'missing').length).toBeLessThanOrEqual(330)
  expect(shown('short  text\n', 'text')).toBe('short text')
})
