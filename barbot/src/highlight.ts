const EXCERPT_LENGTH = 320
const LEAD = 80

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

/** A short piece of the text around the first match, split into marked and unmarked parts. */
export function excerpt(text: string, query: string): TextPart[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  const pattern = matcher(query)
  const first = pattern ? clean.search(pattern) : -1

  let start = 0
  let end = clean.length
  if (clean.length > EXCERPT_LENGTH) {
    if (first > LEAD) start = clean.indexOf(' ', first - LEAD) + 1 || first
    if (start > first && first >= 0) start = first
    if (end - start > EXCERPT_LENGTH) end = Math.max(clean.lastIndexOf(' ', start + EXCERPT_LENGTH), start + LEAD)
  }
  const shown = `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`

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
