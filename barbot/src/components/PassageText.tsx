import { Fragment, memo, type ReactNode } from 'react'
import type { TextPart } from '../highlight'
import { findSignedNumbers } from '../signedNumbers'

/** Text of a document, with the marked parts. Numbers keep their signs on the correct side in Hebrew lines. */
export const PassageText = memo(function PassageText({ parts }: { parts: string | TextPart[] }) {
  const all = typeof parts === 'string' ? [{ text: parts, isMatch: false }] : parts
  const text = all.map((part) => part.text).join('')
  const numbers = findSignedNumbers(text)

  let end = 0
  const ranges = all.map(({ text: { length }, isMatch }) => ({ start: end, end: (end += length), isMatch }))

  /** A part of the text, with its marks. `show` draws what is inside or between them. */
  function draw(from: number, to: number, show: (from: number, to: number) => ReactNode): ReactNode[] {
    return ranges.flatMap(({ start, end, isMatch }) => {
      const [a, b] = [Math.max(start, from), Math.min(end, to)]
      if (a >= b) return []
      const Tag = isMatch ? 'mark' : Fragment
      return <Tag key={a}>{show(a, b)}</Tag>
    })
  }
  const plain = (from: number, to: number) => text.slice(from, to)

  function withNumbers(from: number, to: number): ReactNode {
    const nodes: ReactNode[] = []
    let done = from
    for (const [start, end] of numbers) {
      if (start < from || end > to) continue
      nodes.push(plain(done, start), <bdi key={start} dir="ltr">{plain(start, end)}</bdi>)
      done = end
    }
    return nodes.length ? [...nodes, plain(done, to)] : plain(from, to)
  }

  // A mark is around whole numbers. When it covers only a part of one, it is inside the number.
  const nodes: ReactNode[] = []
  let done = 0
  for (const [start, end] of numbers) {
    if (!ranges.some((range) => range.start > start && range.start < end)) continue
    nodes.push(...draw(done, start, withNumbers), <bdi key={start} dir="ltr">{draw(start, end, plain)}</bdi>)
    done = end
  }
  return <>{nodes}{draw(done, text.length, withNumbers)}</>
})
