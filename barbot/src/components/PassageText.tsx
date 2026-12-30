import { memo, useState } from 'react'
import { textDirection } from '../format'
import type { TextPart } from '../highlight'
import { usePreferences } from '../preferences'
import { findBlocks, readCell, type TextBlock } from '../tables'
import { MarkedText } from './MarkedText'

/** A browser is slow when it draws a sheet with many thousands of rows at once. */
const ROWS_AT_ONCE = 500

interface Props {
  parts: string | TextPart[]
  /** The whole text, when `parts` is a piece of it. Its tables decide on which side a table starts. */
  whole?: string
}

/** Text of a document with its tables and the marked parts. It needs an element that can hold a table. */
export const PassageText = memo(function PassageText({ parts, whole }: Props) {
  const all = typeof parts === 'string' ? [{ text: parts, isMatch: false }] : parts
  const text = all.map((part) => part.text).join('')
  const blocks = findBlocks(text)
  if (!blocks.some(({ table }) => table)) return <MarkedText parts={all} />

  const tables = whole && findBlocks(whole).filter(({ table }) => table).map(({ start, end }) => whole.slice(start, end)).join('\n')
  const directionOf = (table: string) => textDirection([tables, table, text].find((part) => part && /\p{L}/u.test(part)) ?? '')

  return blocks.map(({ start, end, table }) =>
    table ? (
      <DocumentTable
        key={start}
        table={table}
        direction={directionOf(text.slice(start, end))}
        partsOf={(cell) => cut(all, cell).map((part) => ({ ...part, text: readCell(part.text) }))}
      />
    ) : (
      <div key={start} dir="auto"><MarkedText parts={cut(all, { start, end })} /></div>
    ),
  )
})

type Cell = Pick<TextBlock, 'start' | 'end'>

/** The parts between two places. A part that crosses one of them is cut. */
function cut(parts: TextPart[], { start, end }: Cell): TextPart[] {
  let from = 0
  return parts.flatMap(({ text, isMatch }) => {
    const piece = text.slice(Math.max(0, start - from), Math.max(0, end - from))
    from += text.length
    return piece ? [{ text: piece, isMatch }] : []
  })
}

interface TableProps {
  table: NonNullable<TextBlock['table']>
  direction: 'rtl' | 'ltr'
  partsOf: (cell: Cell) => TextPart[]
}

function DocumentTable({ table: { header, rows }, direction, partsOf }: TableProps) {
  const { t } = usePreferences()
  const [limit, setLimit] = useState(ROWS_AT_ONCE)
  const width = rows.slice(0, limit).reduce((most, row) => Math.max(most, row.length), header?.length ?? 0)
  const columns = Array.from({ length: width }, (_, column) => column)
  // Each cell finds its own direction, but all cells of a column start on the same side.
  const show = (cell?: Cell) => cell && <bdi><MarkedText parts={partsOf(cell)} /></bdi>

  return (
    <>
      <div className="table-scroll document-table" dir={direction}>
        <table>
          {header && (
            <thead>
              <tr>{columns.map((column) => <th key={column} scope="col">{show(header[column])}</th>)}</tr>
            </thead>
          )}
          <tbody>
            {rows.slice(0, limit).map((row, index) => (
              <tr key={index}>{columns.map((column) => <td key={column}>{show(row[column])}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button className="small-button" onClick={() => setLimit(limit + ROWS_AT_ONCE)}>
          {t('moreRows', { shown: String(limit), total: String(rows.length) })}
        </button>
      )}
    </>
  )
}
