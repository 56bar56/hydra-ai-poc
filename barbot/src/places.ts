import type { SourceLocation } from './api/types'

const MAX_NAMES = 3
const MAX_LENGTH = 60

/** Places of one kind, short enough for a list: 1–5, 8 for numbers, and the first names of others. */
export function shortenPlaces(locations: SourceLocation[]): { text: string; more: number } {
  const values = locations.map(({ value }) => value)
  if (!values.every((value) => /^\d+$/.test(value))) {
    const names = values.slice(0, MAX_NAMES).map((name) => (name.length > MAX_LENGTH ? `${name.slice(0, MAX_LENGTH)}…` : name))
    return { text: names.join(', '), more: Math.max(0, values.length - MAX_NAMES) }
  }
  const ranges: [first: number, last: number][] = []
  for (const number of values.map(Number).sort((a, b) => a - b)) {
    const range = ranges.at(-1)
    if (range && number <= range[1] + 1) range[1] = number
    else ranges.push([number, number])
  }
  const text = ranges.map(([first, last]) => (first === last ? `${first}` : `${first}${last === first + 1 ? ', ' : '–'}${last}`))
  return { text: text.join(', '), more: 0 }
}
