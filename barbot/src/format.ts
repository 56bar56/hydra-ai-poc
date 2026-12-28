import type { SourceLocation } from './api/types'

/** The address of a document, opened at a passage. */
export const passagePath = (documentId: string, { kind, value }: SourceLocation) =>
  `/documents/${encodeURIComponent(documentId)}?location=${encodeURIComponent(`${kind}:${value}`)}`

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`
}

/** Hebrew text often starts with an English name, so this looks at all the letters, not only the first. */
export function textDirection(text: string): 'rtl' | 'ltr' {
  const hebrew = text.match(/[\u05D0-\u05EA]/g)?.length ?? 0
  const latin = text.match(/[a-z]/gi)?.length ?? 0
  return hebrew > 0 && hebrew >= latin / 2 ? 'rtl' : 'ltr'
}

export function formatTokens(tokens: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(tokens)
}
