// In a line from right to left, browsers move the signs of a number to its other side: -0.67*** becomes ***0.67-.
// These are the numbers that must be kept together, from left to right.

const NUMBER = String.raw`\.?\d+(?:[.,:/-]\d+)*`
const CURRENCY = '[₪$€£]'
/** They stay with the number too, or else they would be the ones to move. */
const UNIT = String.raw`[\p{Script=Latin}µ%‰°₪$€£]*`
/** After ב- or 2023- the hyphen joins two words, so a sign needs a space or an opening before it. */
const SIGN = String.raw`(?<=^|[\s(\[{|,;:/=<>…*])(?:\+/-|[-+−–±])`
/** The stars of a note, such as 0.67***, but not those that end bold text in Markdown. */
const STARS = String.raw`(?:(?<!(?:^|[\s(|])\*+[^\s*|].*)\*+)`

/** After a joining hyphen, as in התשע"א-2011*, the star belongs to the Hebrew sentence and not to the number. */
const NOT_JOINED = String.raw`(?<![\p{Script=Latin}\d.*\-–־\u00ad])`

const SIGNED = new RegExp(
  `${SIGN}${CURRENCY}?${NUMBER}${UNIT}${STARS}?|${NOT_JOINED}${CURRENCY}?${NUMBER}${UNIT}${STARS}`,
  'gu',
)

/** Where the numbers with signs are: the start, and the end after the last character. */
export const findSignedNumbers = (text: string): [start: number, end: number][] =>
  [...text.matchAll(SIGNED)].map(({ 0: found, index }) => [index, index + found.length])
