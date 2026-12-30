// In a line from right to left, browsers move the signs of a number to its other side: -0.67*** becomes ***0.67-.
// This finds what must be kept together, from left to right.

const NUMBER = String.raw`\.?\d+(?:[.,:/-]\d+)*(?:[eE][-+−]?\d+)?`
const CURRENCY = '[₪$€£]'
/**
 * Such as %, °C, km/h or m². They stay with the number too, or else they would be the ones to move.
 * The limits keep it fast on a very long line.
 */
const UNIT = String.raw`(?:[\p{Script=Latin}µ%‰°₪$€£²³][\p{Script=Latin}µ%‰°₪$€£²³\d]{0,15}(?:[/·^][\p{Script=Latin}µ²³\d]{1,15}){0,3})?`
/** After ב- or 2023- the hyphen joins two words, so a sign needs a space or an opening before it. */
const BEFORE_SIGN = String.raw`(?<=^|[\s(\[{|,;:/=<>≤≥~…*]|(?:^|[\s(])["'״׳])`
const SIGN = String.raw`(?:\+/-|[-+−–±])`
/** Not in the middle of a number, and not after a joining hyphen: in התשע"א-2011* the star belongs to the sentence. */
const BEFORE_STARS = String.raw`(?<![\p{Script=Latin}\d.*\-–־\u00ad]|\d[,:/])`
/** The stars of a note, such as 0.67***, but not those of 5*3. */
const STARS = String.raw`\*+(?![*\p{L}\p{N}(]|[-+−.]\d)`

const SIGNED = new RegExp(
  `${BEFORE_SIGN}${CURRENCY}?${SIGN}${CURRENCY}?${NUMBER}${UNIT}(?<stars>${STARS})?|` +
    `${BEFORE_STARS}${CURRENCY}?${NUMBER}${UNIT}(?<onlyStars>${STARS})`,
  'gu',
)

/** Text between letters that are written from right to left. */
const SEGMENT = /[^\n\p{Script=Hebrew}\p{Script=Arabic}]+/gu
const BOLD_REACH = 200

type Range = [start: number, end: number]

/** Whether these stars end bold text in Markdown, as in **up by 5**. */
function endsBold(text: string, start: number, stars: string): boolean {
  const line = text.slice(Math.max(0, start - BOLD_REACH), start).split('\n').at(-1)!
  return [...line.matchAll(/(?<=^|[\s(|])\*+(?![\s*|])/g)].some(([opening]) => opening === stars)
}

/** Where the numbers with signs are: the start, and the end after the last character. */
export function findSignedNumbers(text: string): Range[] {
  const numbers: { start: number; end: number; hasStars: boolean }[] = []
  for (const { 0: found, index: start, groups } of text.matchAll(SIGNED)) {
    const stars = groups!.stars ?? groups!.onlyStars ?? ''
    const isBold = stars !== '' && endsBold(text, start, stars)
    if (isBold && groups!.onlyStars) continue
    numbers.push({ start, end: start + found.length - (isBold ? stars.length : 0), hasStars: stars !== '' && !isBold })
  }
  if (numbers.length === 0) return []

  const ranges: Range[] = []
  let next = 0
  for (const { 0: segment, index: from } of text.matchAll(SEGMENT)) {
    const to = from + segment.length
    const here: typeof numbers = []
    while (next < numbers.length && numbers[next].start < to) here.push(numbers[next++])
    if (here.length === 0) continue

    // From the first Latin letter on, browsers already write from left to right, as in "r = -0.54". Only stars
    // at the very end would still move, and then all of it must stay together: "p < 0.05*".
    const latin = firstLatin(segment, from, here)
    const last = here.at(-1)!
    for (const { start, end } of here) if (start < latin) ranges.push([start, end])
    if (last.start > latin && last.hasStars && !/[\p{L}\p{N}]/u.test(text.slice(last.end, to))) ranges.push([latin, last.end])
  }
  return ranges
}

/** The place of the first Latin letter that is not the unit of one of the numbers. */
function firstLatin(segment: string, from: number, numbers: { start: number; end: number }[]): number {
  let next = 0
  for (const { index } of segment.matchAll(/\p{Script=Latin}/gu)) {
    const place = from + index
    while (next < numbers.length && numbers[next].end <= place) next++
    if (next === numbers.length || place < numbers[next].start) return place
  }
  return Infinity
}
