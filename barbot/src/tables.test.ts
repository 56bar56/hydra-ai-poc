import { expect, it } from 'vitest'
import { excerpt } from './highlight'
import { findBlocks, readCell } from './tables'

const read = (text: string) =>
  findBlocks(text).map(({ start, end, table }) => {
    const cells = (row: { start: number; end: number }[]) => row.map((cell) => readCell(text.slice(cell.start, cell.end)))
    return table ? { header: table.header && cells(table.header), rows: table.rows.map(cells) } : text.slice(start, end)
  })

it('finds tables between texts', () => {
  expect(read('Prices | 2026\n| Plan | Price |\n|---|---|\n| Basic | 9 |\n\nAfter\n\n|  |  |\n|---|---|\n| x | |\n')).toEqual([
    'Prices | 2026',
    { header: ['Plan', 'Price'], rows: [['Basic', '9']] },
    'After',
    { header: null, rows: [['x', '']] },
  ])
})

it('keeps a | that belongs to a cell, and rows of other lengths', () => {
  expect(read('| a \\| b |  | c |\n|:-:|---|---|\n|  | 1\n| 1 | 2 | 3 | 4 |')).toEqual([
    { header: ['a | b', '', 'c'], rows: [['', '1'], ['1', '2', '3', '4']] },
  ])
})

it('does not take other text for a table', () => {
  for (const text of ['a | b\nc | d', 'Title\n---\na | b', '| a | b |', '|---|---|', 'a | b\n- | c', '']) {
    expect(read(text)).toEqual(text ? [text] : [])
  }
})

it('keeps a row with - in each cell', () => {
  expect(read('| a | b |\n|---|---|\n| - | - |\n| c | d |')).toEqual([{ header: ['a', 'b'], rows: [['-', '-'], ['c', 'd']] }])
})

it('is fast on a very long line', () => {
  const start = performance.now()
  findBlocks(`${' '.repeat(200_000)}|x\n${'- '.repeat(100_000)}|\n${'|-'.repeat(100_000)}x`)
  expect(performance.now() - start).toBeLessThan(1000)
})

const rows = Array.from({ length: 30 }, (_, i) => `| שנה ${1990 + i} | ${i}.5 |`)
const table = `| שנה | GDP |\n|---|---|\n${rows.join('\n')}\n`
const shown = (text: string, query: string) => excerpt(text, query).map(({ text }) => text).join('')

it('shows the header and the rows around the best match in a search result', () => {
  expect(shown(table, 'GDP 2005')).toBe(`| שנה | GDP |\n|---|---|\n${rows.slice(14, 18).join('\n')}`)
  expect(excerpt(table, 'GDP 2005').filter(({ isMatch }) => isMatch).map(({ text }) => text)).toEqual(['GDP', '2005'])
  expect(shown(table, 'other')).toBe(`| שנה | GDP |\n|---|---|\n${rows.slice(0, 4).join('\n')}`)
})

it('shows the text of a search result, the table, or both', () => {
  const text = `Growth by year\n${table}\nThe end`
  expect(shown(text, 'growth')).toBe('Growth by year')
  expect(shown(text, 'missing')).toBe(`Growth by year\n\n${shown(table, 'missing')}`)
  expect(shown(text, '1999')).toBe(shown(table, '1999'))
  expect(shown(text, 'end 1999')).toBe(`${shown(table, '1999')}\n\nThe end`)
})

it('shortens long cells around the match', () => {
  const result = shown(`|  |  |\n|---|---|\n| ${'before '.repeat(100)}a \\| needle ${'after '.repeat(100)}| 1 |`, 'needle')
  expect(result).toMatch(/^\| {2}\| {2}\|\n\|---\|---\|\n\| …before .* a \\\| needle after .*… \| 1 \|$/)
  expect(result.length).toBeLessThan(220)
})
