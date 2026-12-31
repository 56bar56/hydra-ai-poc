import { findBlocks, readCell, writeRow, type TextBlock } from './tables'

const EXCERPT_LENGTH = 320
const LEAD = 80
const CELL_LENGTH = 160
const MAX_ROWS = 4

// Words that are in nearly every text. Marking them would hide the ones that matter.
const COMMON_WORDS = new Set(
  (
    'a an and are as at be by can do does for from how i in is it my of on or our that the this to was we what when ' +
    'where which who why with you your של את הוא היא הם הן זה זו זאת על אל עם כל כי אם או גם לא יש מה מי מתי איך איפה למה כמה האם'
  ).split(' '),
)

export interface TextPart {
  text: string
  isMatch: boolean
}

/**
 * Finds words that start with a word of the query. Hebrew words may have prefixes such as ו, ה or ב.
 * Returns null when there is nothing worth marking.
 */
function matcher(query: string): RegExp | null {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const terms = [...new Set(words)].filter((word) => word.length > 1 && !COMMON_WORDS.has(word))
  if (terms.length === 0) return null
  // A short word only matches as a whole, or else "he" would match "help".
  const options = terms.map((term) => (term.length > 3 ? `${term}[\\p{L}\\p{N}]*` : `${term}(?![\\p{L}\\p{N}])`))
  return new RegExp(`(?<![\\p{L}\\p{N}])[והבלשכמ]{0,3}(?:${options.join('|')})`, 'giu')
}

/** A short piece of the text around the first match. */
function shorten(text: string, pattern: RegExp | null, length = EXCERPT_LENGTH): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  const first = pattern ? clean.search(pattern) : -1

  let start = 0
  let end = clean.length
  if (clean.length > length) {
    if (first > LEAD) start = clean.indexOf(' ', first - LEAD) + 1 || first
    if (start > first && first >= 0) start = first
    if (end - start > length) end = Math.max(clean.lastIndexOf(' ', start + length), start + LEAD)
  }
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`
}

/** The header of the table and the rows around the one with the most words of the query. */
function shortenTable(text: string, { header, rows }: NonNullable<TextBlock['table']>, best: number, pattern: RegExp | null) {
  const write = (row: { start: number; end: number }[]) =>
    writeRow(row.map(({ start, end }) => shorten(readCell(text.slice(start, end)), pattern, CELL_LENGTH)))
  const width = Math.max(1, header?.length ?? rows[0].length)

  const shown = rows.slice(best, best + 1).map(write)
  let [from, to] = [best, best + 1]
  const hasRoom = (row: string) => shown.length < MAX_ROWS && [...shown, row].join('').length <= EXCERPT_LENGTH
  // One row before it, and the rows after it.
  if (from > 0 && hasRoom(write(rows[from - 1]))) shown.unshift(write(rows[--from]))
  while (to < rows.length && hasRoom(write(rows[to]))) shown.push(write(rows[to++]))
  return `${header ? write(header) : writeRow(Array(width).fill(''))}|${'---|'.repeat(width)}\n${shown.join('')}`
}

/** A short piece of a text with tables: the text with a match, the table with the best match, or both. */
function shortenBlocks(text: string, blocks: TextBlock[], pattern: RegExp | null): string {
  const countWords = ({ start, end }: { start: number; end: number }) =>
    pattern ? new Set(text.slice(start, end).toLowerCase().match(pattern)).size : 0
  const countInRow = (row: { start: number; end: number }[]) =>
    row.length ? countWords({ start: row[0].start, end: row.at(-1)!.end }) : 0

  let table = { block: undefined as TextBlock | undefined, row: 0, inRow: 0, inHeader: 0 }
  for (const block of blocks) {
    if (!block.table) continue
    const counts = block.table.rows.map(countInRow)
    const inRow = counts.reduce((most, count) => Math.max(most, count), 0)
    const inHeader = countInRow(block.table.header ?? [])
    if (!table.block || inRow > table.inRow || (inRow === table.inRow && inHeader > table.inHeader)) {
      table = { block, row: Math.max(0, counts.indexOf(inRow)), inRow, inHeader }
    }
  }
  const matchInTable = table.inRow + table.inHeader > 0
  const prose = blocks.find((block) => !block.table && countWords(block) > 0) ?? (matchInTable ? undefined : blocks.find((block) => !block.table))
  const isTableShown = matchInTable || !prose || countWords(prose) === 0
  return [prose, isTableShown ? table.block : undefined]
    .filter((block) => block !== undefined)
    .sort((a, b) => a.start - b.start)
    .map((block) =>
      block.table ? shortenTable(text, block.table, table.row, pattern) : `${shorten(text.slice(block.start, block.end), pattern)}\n`,
    )
    .join('\n')
    .trim()
}

/** A short piece of the text around the matches, split into marked and unmarked parts. Tables stay tables. */
export function excerpt(text: string, query: string): TextPart[] {
  const pattern = matcher(query)
  const blocks = findBlocks(text)
  const shown = blocks.some(({ table }) => table) ? shortenBlocks(text, blocks, pattern) : shorten(text, pattern)

  const parts: TextPart[] = []
  let done = 0
  for (const match of pattern ? shown.matchAll(pattern) : []) {
    if (match.index > done) parts.push({ text: shown.slice(done, match.index), isMatch: false })
    parts.push({ text: match[0], isMatch: true })
    done = match.index + match[0].length
  }
  if (done < shown.length) parts.push({ text: shown.slice(done), isMatch: false })
  return parts
}
