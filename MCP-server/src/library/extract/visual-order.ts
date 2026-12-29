/** A letter as drawn on the page. */
export interface Glyph {
  char: string;
  left: number;
  right: number;
}

const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
const LTR = /(?![\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC])\p{L}/u;
const DIGIT = /\p{Nd}/u;
const MARK = /\p{M}/u;
const RAISED_DIGIT = /[⁰¹²³⁴-⁹]/;
const MAX_BRACKETS = 50; // in one line. A real line has far fewer
const MIRROR: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '<': '>',
  '>': '<',
  '«': '»',
  '»': '«',
};

/**
 * Turns the letters of one printed line into text in reading order.
 *
 * PDF libraries often return Hebrew lines that mix in numbers or English in the wrong order. The place
 * of each letter on the page is reliable, so the order is rebuilt from that.
 */
export function lineToText(glyphs: Glyph[], fontSize: number, pageIsRtl: boolean): string {
  const clusters = addSpaces(groupMarks(glyphs), fontSize);
  const text = clusters.map((cluster) => cluster.char).join('');
  if (!RTL.test(text)) {
    // A line with only numbers goes on from the Hebrew around it, as a row of a table or the end of a sentence.
    // A formula, which has a "=", is left as it is.
    const isHebrewNumbers = pageIsRtl && !LTR.test(text) && DIGIT.test(text) && !text.includes('=');
    return (isHebrewNumbers ? readRtl(clusters) : turnReversedPairs(text)).trim();
  }
  return (lineIsRtl(text, pageIsRtl) ? readRtl(clusters) : readLtr(clusters)).trim();
}

export function countWords(text: string): { rtl: number; ltr: number } {
  const words = text.split(/\s+/);
  return {
    rtl: words.filter((word) => RTL.test(word)).length,
    ltr: words.filter((word) => !RTL.test(word) && LTR.test(word)).length,
  };
}

function lineIsRtl(text: string, pageIsRtl: boolean): boolean {
  const strong = [...text].filter((char) => RTL.test(char) || LTR.test(char));
  const first = RTL.test(strong[0]!);
  const last = RTL.test(strong.at(-1)!);
  if (first && last) return true;
  if (!first && !last) return false;
  // On a Hebrew page it is a Hebrew line, also when most of its words are English.
  if (pageIsRtl) return true;
  const { rtl, ltr } = countWords(text);
  return rtl > ltr;
}

/** Attaches vowel points to the letter they are drawn on. */
function groupMarks(glyphs: Glyph[]): Glyph[] {
  const bases = glyphs.filter((glyph) => !MARK.test(glyph.char)).map((glyph) => ({ ...glyph }));
  bases.sort((a, b) => a.left + a.right - (b.left + b.right));
  for (const mark of glyphs.filter((glyph) => MARK.test(glyph.char))) {
    const center = (mark.left + mark.right) / 2;
    let best: Glyph | undefined;
    let bestDistance = Infinity;
    for (const base of bases) {
      if (base.char.trim() === '') continue;
      const distance =
        Math.max(base.left - center, center - base.right, 0) * 1000 +
        Math.abs(center - (base.left + base.right) / 2);
      if (distance < bestDistance) [best, bestDistance] = [base, distance];
    }
    if (best) {
      best.char += mark.char;
      if (bestDistance < 1000) best.left = Math.min(best.left, mark.left);
    }
  }
  return bases;
}

/** Puts spaces where there are visible gaps. Stored spaces only lower how wide a gap must be. */
function addSpaces(clusters: Glyph[], fontSize: number): Glyph[] {
  const result: Glyph[] = [];
  let sawSpace = false;
  for (const cluster of clusters) {
    if (cluster.char.trim() === '') {
      sawSpace = true;
      continue;
    }
    const previous = result.at(-1);
    if (previous && cluster.left - previous.right > fontSize * (sawSpace ? 0.08 : 0.18)) {
      result.push({ char: ' ', left: previous.right, right: cluster.left });
    }
    result.push(cluster);
    sawSpace = false;
  }
  return result;
}

function readRtl(clusters: Glyph[]): string {
  const parts: string[] = [];
  for (let i = 0; i < clusters.length;) {
    const end = ltrRunEnd(clusters, i);
    if (end > i) {
      parts.push(turnReversedPairs(join(clusters.slice(i, end))));
      i = end;
    } else {
      parts.push(clusters[i]!.char);
      i++;
    }
  }
  const mirrored = parts.map((part) => MIRROR[part] ?? part).reverse();
  const asDrawn = [...parts].reverse();
  // Some programs store brackets as drawn and some as typed. Keep the version whose pairs match.
  const best = unmatchedBrackets(asDrawn) < unmatchedBrackets(mirrored) ? asDrawn : mirrored;
  return fixBrackets(best).join('');
}

/** Some programs store the brackets of English text the wrong way round, as in "33)2(". */
function turnReversedPairs(text: string): string {
  let result = text;
  // With spaces or signs at the ends they are parts of two other pairs: "above) and (below", "log(x)+log(".
  for (const match of text.matchAll(/\)([\p{L}\p{N}](?:[^()]*[\p{L}\p{N}])?)\(/gu)) {
    const before = [...text.slice(0, match.index)];
    const isOpen =
      before.filter((char) => char === '(').length > before.filter((char) => char === ')').length;
    if (isOpen) continue;
    const end = match.index + match[0].length;
    const turned = `${result.slice(0, match.index)}(${match[1]!})${result.slice(end)}`;
    if (unmatchedBrackets([...turned]) < unmatchedBrackets([...result])) result = turned;
  }
  return result;
}

function fixBrackets(parts: string[]): string[] {
  if (parts.length === 1) return parts;
  if (unmatchedBrackets(parts) === 0 && !parts.join('').includes('()')) return parts;
  if (parts.filter((part) => part in MIRROR).length > MAX_BRACKETS) return parts;
  const turned = ['()', '[]', '{}'].reduce(turnBrackets, parts);
  return unmatchedBrackets(turned) > unmatchedBrackets(parts) ? parts : turned;
}

/**
 * Some programs store brackets both ways in one line. Then each bracket is turned by itself, to the side
 * that fits the text around it and leaves the fewest without a pair.
 */
function turnBrackets(parts: string[], pair: string): string[] {
  let options = [{ open: 0, cost: 0, parts: [] as string[] }];
  for (const [i, part] of parts.entries()) {
    if (part.length !== 1 || !pair.includes(part)) {
      for (const option of options) option.parts.push(part);
      continue;
    }
    const before = sideOf(parts[i - 1]?.at(-1));
    const after = sideOf(parts[i + 1]?.[0]);
    const best = new Map<number, (typeof options)[number]>();
    for (const option of options) {
      for (const bracket of [part, MIRROR[part]!]) {
        const opens = bracket === pair[0];
        const fitsBadly = opens ? leans(before, after) : leans(after, before);
        // Two that open together are rare: "4(א)(2)" is more likely than "4(א((2)".
        const isDouble = opens && option.parts.at(-1) === pair[0];
        // Nothing between them is right only in code, such as "main()".
        const isEmptyPair =
          !opens && option.parts.at(-1) === pair[0] && !LTR.test(option.parts.at(-2)?.at(-1) ?? '');
        const hasNoPair = !opens && option.open === 0;
        const open = hasNoPair ? 0 : option.open + (opens ? 1 : -1);
        const cost =
          option.cost +
          (fitsBadly || isEmptyPair ? 4 : 0) +
          (hasNoPair ? 1.2 : 0) +
          (isDouble ? 0.5 : 0) +
          (bracket === part ? 0 : 1);
        if (cost < (best.get(open)?.cost ?? Infinity)) {
          best.set(open, { open, cost, parts: [...option.parts, bracket] });
        }
      }
    }
    options = [...best.values()];
  }
  // A bracket often closes on a later line, so an open one is no reason to turn another.
  const total = (option: (typeof options)[number]) => option.cost + option.open * 0.3;
  return options.reduce((best, option) => (total(option) < total(best) ? option : best)).parts;
}

/** Whether a bracket belongs to what is on its first side, and not to what is on its second side. */
function leans(first: Side, second: Side): boolean {
  return (
    (first === 'text' && second !== 'text' && second !== 'bracket') ||
    (first === 'sign' && second === 'space')
  );
}

type Side = 'text' | 'sign' | 'space' | 'bracket';

/** What is next to a bracket. Another bracket, which may be turned too, and an invisible mark say nothing. */
function sideOf(char: string | undefined): Side {
  if (char === undefined || /\s/.test(char)) return 'space';
  if (/[.,:;!?\-–—־/]/.test(char)) return 'sign';
  return /[()[\]{}\u200E\u200F]/.test(char) ? 'bracket' : 'text';
}

/** Where a run that is read left to right (English, or a number) ends, or `start` if none begins here. */
function ltrRunEnd(clusters: Glyph[], start: number): number {
  const kind = (index: number) => kindOf(clusters[index]?.char ?? '');
  const isRaised = (index: number) => RAISED_DIGIT.test(clusters[index]?.char ?? '');
  const raisedEnd = (index: number) => {
    let end = index;
    for (let i = index; i < clusters.length; i++) {
      if (isRaised(i)) end = i + 1;
      else if (end === index || !/^[,\-–*]$/.test(clusters[i]!.char)) break;
    }
    return end;
  };
  // A footnote number is drawn to the left of the Hebrew or the number that it belongs to.
  if (isRaised(start)) return raisedEnd(start);
  if (kind(start) !== 'ltr' && kind(start) !== 'digit') {
    // A minus or currency sign directly before a number belongs to it.
    const isSign = /^[+\-−–$€£₪#]$/.test(clusters[start]!.char);
    if (!isSign || kind(start + 1) !== 'digit' || (start > 0 && kind(start - 1) !== 'other')) return start;
    if (/^[-−–]$/.test(clusters[start]!.char)) {
      // After "%" and before a year it is the dash of a range, as in "4%–5%".
      const isAfterGap = start === 0 || /^[\s()[\]]$/.test(clusters[start - 1]!.char);
      // A real minus sign, or a dash directly after a bracket, is not the dash of a range.
      const canBeRange = clusters[start]!.char !== '−' && !/^[()[\]]$/.test(clusters[start - 1]?.char ?? '');
      const isYear = /^(?:19|20)\d\d(?![\d.,])/.test(join(clusters.slice(start + 1, start + 6)));
      if (!isAfterGap || (canBeRange && isYear)) return start;
    }
  }
  let end = raisedEnd(start + 1);
  let hasLetters = kind(start) === 'ltr';
  for (let i = end; i < clusters.length; i++) {
    const current = kind(i);
    if (current === 'rtl') break;
    if (current === 'other') continue;
    const gap = clusters.slice(end, i).map((cluster) => cluster.char);
    const joinsNumber = gap.length === 0 || (gap.length === 1 && /^[.,:/\-–]$/.test(gap[0]!));
    if (current === 'digit' && !hasLetters && !joinsNumber && kind(end - 1) === 'digit') break;
    if (current === 'ltr') hasLetters = true;
    end = raisedEnd(i + 1);
    i = end - 1;
  }
  const isBracket = (index: number) => /^[()]$/.test(clusters[index]?.char ?? '');
  const brackets = [];
  for (let i = start; i < end; i++) if (isBracket(i)) brackets.push(i);
  // In "Smith (2020)" the last bracket belongs to the English too, also inside other brackets.
  const endsWithPair = brackets.length % 2 === 1 && isBracket(end);
  // In "(Smith (2020), p. 5)" the brackets inside are pairs, and the first opens like the one before the English.
  const hasPairsInside =
    brackets.length % 2 === 0 && clusters[start - 1]?.char === clusters[brackets[0]!]?.char;
  // In "0.08 (AAA)" the bracket after the English closes the one before it, so the number is a run of its own.
  if (brackets.length > 0 && isBracket(start - 1) && !endsWithPair && !hasPairsInside) return brackets[0]!;
  if (endsWithPair) end++;
  if (/^[%°]$/.test(clusters[end]?.char ?? '') && kind(end - 1) === 'digit') end++;
  // The stars of a result in a table, as in "-0.67***". A phone number such as "*5555" also has a star here.
  if (/^[+\-−–]?\d+\.\d+%?$|^[+\-−–]\d+%?$/.test(join(clusters.slice(start, end)))) {
    while (clusters[end]?.char === '*') end++;
  }
  return end;
}

function readLtr(clusters: Glyph[]): string {
  const parts: string[] = [];
  for (let i = 0; i < clusters.length;) {
    if (kindOf(clusters[i]!.char) !== 'rtl') {
      parts.push(clusters[i]!.char);
      i++;
      continue;
    }
    let end = i + 1;
    for (let j = end; j < clusters.length && kindOf(clusters[j]!.char) !== 'ltr'; j++) {
      if (kindOf(clusters[j]!.char) === 'rtl') end = j + 1;
    }
    parts.push(readRtl(clusters.slice(i, end)));
    i = end;
  }
  return parts.join('');
}

function kindOf(char: string): 'rtl' | 'ltr' | 'digit' | 'other' {
  if (RTL.test(char)) return 'rtl';
  if (LTR.test(char)) return 'ltr';
  return DIGIT.test(char) ? 'digit' : 'other';
}

function unmatchedBrackets(parts: string[]): number {
  let open = 0;
  let unmatched = 0;
  for (const part of parts) {
    if ('([{'.includes(part)) open++;
    else if (')]}'.includes(part)) {
      if (open > 0) open--;
      else unmatched++;
    }
  }
  return unmatched + open;
}

function join(clusters: Glyph[]): string {
  return clusters.map((cluster) => cluster.char).join('');
}
