// Niqqud and cantillation marks. The maqaf (05BE) and other punctuation in this range are kept.
const HEBREW_MARKS = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g;
const INVISIBLE = /[\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;
const DOUBLE_QUOTES = /[\u05F4\u201C-\u201F\u2033\u00AB\u00BB]|\u05F3\u05F3/g;
const SINGLE_QUOTES = /[\u05F3\u2018-\u201B\u2032`\u00B4]/g;
const DASHES = /[\u05BE\u2010-\u2015\u2212]/g;
// NFKC makes raised digits normal, and then a footnote number would become part of the year or word before it.
const FOOTNOTE_EDGE = /(?<=[\dא-ת])(?=[⁰¹²³⁴-⁹])|(?<=[⁰¹²³⁴-⁹])(?=\d)/g;
const WORD = /[\p{L}\p{N}]+(?:["'\-_.][\p{L}\p{N}]+)*/gu;
const MAX_TERMS = 32;

// Words that appear in nearly every text. Left in, they push wrong results above right ones.
const COMMON_WORDS = new Set(
  (
    'a about all an and any are as at be been but by can could did do does for from get had has have how i if in ' +
    'into is it its may me my no not of on or our should so than that the their them then there these they this ' +
    'to up us was we were what when where which who why will with would you your ' +
    'של את אתה אתם אני אנחנו הוא היא הם הן זה זו זאת אלה על אל עם כל כי אם או גם לא אין יש רק עד מן מה מי מתי ' +
    'איך איפה למה כמה האם איזה איזו היה היתה הייתה היו להיות כמו אבל אז כן לי לו לה לנו להם שלי שלו שלה שלנו שלהם ' +
    'צריך אפשר'
  ).split(' '),
);

/** Unifies spelling variants while keeping upper and lower case. */
export function cleanText(text: string): string {
  return text
    .replace(INVISIBLE, '')
    .replace(DOUBLE_QUOTES, '"')
    .replace(SINGLE_QUOTES, "'")
    .replace(DASHES, '-')
    .replace(FOOTNOTE_EDGE, ' ')
    .normalize('NFKC')
    .replace(HEBREW_MARKS, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The form that word search works on. */
export function toSearchText(text: string): string {
  return cleanText(text).toLowerCase();
}

export function splitWords(searchText: string): string[] {
  return searchText.match(WORD) ?? [];
}

export function queryTerms(query: string): string[] {
  const searchText = toSearchText(query);
  const words = [...new Set(splitWords(searchText))];
  // Single letters and common words match nearly everything. Use them only when there is nothing else.
  const useful = words.filter((word) => word.length > 1 && !COMMON_WORDS.has(word));
  const terms = useful.length > 0 ? useful : words;
  return terms.slice(0, MAX_TERMS);
}
