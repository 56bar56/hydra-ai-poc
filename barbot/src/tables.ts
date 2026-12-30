// A table in the text of a document has the form that Markdown uses, see Passage in api/types.ts.

interface Range {
  start: number
  end: number
}

/** A table, or the text before, after or between tables. The places are those in the whole text. */
export interface TextBlock extends Range {
  table?: {
    /** Null when it is not known. */
    header: Range[] | null
    rows: Range[][]
  }
}

/** The cells of a line, without the spaces around them. In a cell, a | has a backslash before it. */
function cellsOf(text: string, line: Range): Range[] {
  const cells: Range[] = []
  let start = line.start
  for (let end = start; end <= line.end; end++) {
    if (end < line.end && (text[end] !== '|' || text[end - 1] === '\\')) continue
    const cell = text.slice(start, end)
    const from = start + cell.length - cell.trimStart().length
    cells.push({ start: Math.min(from, end), end: Math.max(Math.min(from, end), start + cell.trimEnd().length) })
    start = end + 1
  }
  const isEmpty = (cell?: Range) => cell?.start === cell?.end
  if (isEmpty(cells[0])) cells.shift()
  if (cells.length > 1 && isEmpty(cells.at(-1))) cells.pop()
  return cells
}

function isSeparator(text: string, line?: Range, minDashes = 1): boolean {
  if (!line) return false
  const content = text.slice(line.start, line.end)
  if (!content.includes('|') || /[^\s|:-]/.test(content)) return false
  const cells = cellsOf(text, line)
  return cells.length > 0 && cells.every(({ start, end }) => end - start >= minDashes && /^:?-+:?$/.test(text.slice(start, end)))
}

/** Finds the tables in a text. A | without a line of dashes below it is not a table. */
export function findBlocks(text: string): TextBlock[] {
  const lines: Range[] = []
  for (let start = 0; start <= text.length; ) {
    const next = text.indexOf('\n', start)
    const end = next === -1 ? text.length : next
    lines.push({ start, end })
    start = end + 1
  }
  const hasBar = (line?: Range) => line !== undefined && text.slice(line.start, line.end).includes('|')

  const blocks: TextBlock[] = []
  let done = 0
  const addText = (end: number) => {
    const block = text.slice(done, end)
    if (block.trim()) blocks.push({ start: done + block.search(/\S/), end: done + block.trimEnd().length })
  }
  for (let index = 0; index < lines.length; index++) {
    if (!hasBar(lines[index]) || !isSeparator(text, lines[index + 1])) continue
    const { start } = lines[index]
    const header = cellsOf(text, lines[index])
    const rows: Range[][] = []
    for (index += 2; hasBar(lines[index]); index++) {
      // A row with - in each cell is a row. A header that was cut can have a second line of dashes.
      if (!isSeparator(text, lines[index], 3)) rows.push(cellsOf(text, lines[index]))
    }
    index--
    addText(start)
    done = lines[index].end
    const isKnown = header.some((cell) => cell.start < cell.end)
    if (isKnown || rows.length > 0) blocks.push({ start, end: done, table: { header: isKnown ? header : null, rows } })
  }
  addText(text.length)
  return blocks
}

/** What a cell says, without the backslashes. */
export const readCell = (cell: string) => cell.replaceAll('\\|', '|')

export function writeRow(cells: string[]): string {
  return `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |\n`
}
