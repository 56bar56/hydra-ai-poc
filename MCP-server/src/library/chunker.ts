import { canMerge, locatePart, mergeLocations } from './locations.ts';
import { findCut, safeCut } from './split-text.ts';
import { DASHES, isEscaped, type TableLine } from './tables.ts';
import type { Location, Section } from './types.ts';

export const CHUNK_SIZE = 1800;
export const CHUNK_OVERLAP = 250;
/** Of a chunk that ends early, before a row that does not fit. */
const MIN_CHUNK_SIZE = CHUNK_SIZE / 4;
const SEPARATORS = ['\n\n', '\n', '. ', ' '];

export interface TextChunk {
  text: string;
  location: Location;
}

/** A section as read from a file. Each row of a table is one section. */
export type ExtractedSection = Section & TableLine;

/** Splits sections into overlapping chunks. A chunk never crosses a page, slide, sheet or heading. */
export function splitIntoChunks(sections: ExtractedSection[]): TextChunk[] {
  const chunks: TextChunk[] = [];
  let group: ExtractedSection[] = [];
  for (const section of sections) {
    if (group.length > 0 && !canMerge(group[0]!.location, section.location)) {
      chunks.push(...splitGroup(group));
      group = [];
    }
    group.push(section);
  }
  if (group.length > 0) chunks.push(...splitGroup(group));
  return chunks;
}

function splitGroup(group: ExtractedSection[]): TextChunk[] {
  const text = group.map((section) => section.text).join('');
  const starts: number[] = [];
  let length = 0;
  for (const section of group) {
    starts.push(length);
    length += section.text.length;
  }

  const chunks: TextChunk[] = [];
  let firstSection = 0;
  // Remembers the line of the previous chunk, so long files are not counted from the top each time.
  let known = { section: -1, offset: 0, line: 0 };

  for (let start = 0; start < text.length;) {
    let end = findCut(text, start, CHUNK_SIZE, SEPARATORS);
    if (isEscaped(text, end)) end--;
    while (firstSection + 1 < starts.length && starts[firstSection + 1]! <= start) firstSection++;
    let lastSection = firstSection;
    while (lastSection + 1 < starts.length && starts[lastSection + 1]! < end) lastSection++;
    // Leave a row whole for the next chunk, unless this one would be very short.
    const rowStart = starts[lastSection]!;
    const { row: lastRow, text: lastText } = group[lastSection]!;
    const cutsRow = lastRow && end < rowStart + lastText.length;
    const cutsHeader = cutsRow && lastRow.hasHeader && !text.slice(rowStart, end).includes(DASHES);
    if (cutsRow && (rowStart - start >= MIN_CHUNK_SIZE || (cutsHeader && rowStart > start))) {
      end = rowStart;
      lastSection--;
    }

    const body = text.slice(start, end);
    if (body.trim() !== '') {
      const locate = (index: number): Location => {
        const section = group[index]!;
        const from = Math.max(0, start - starts[index]!);
        const to = Math.min(section.text.length, end - starts[index]!);
        if (section.location.kind !== 'lines') return section.location;
        const base = known.section === index ? known : { offset: 0, line: section.location.from };
        const location = locatePart(
          { text: section.text.slice(base.offset, to), location: { ...section.location, from: base.line } },
          from - base.offset,
          to - base.offset,
        );
        if (location.kind === 'lines') known = { section: index, offset: from, line: location.from };
        return location;
      };
      const first = locate(firstSection);
      const location = lastSection === firstSection ? first : mergeLocations(first, locate(lastSection));
      const { text: section, row } = group[firstSection]!;
      const cut = section.slice(0, start - starts[firstSection]!);
      const header =
        row && !(cut === '' && row.hasHeader && body.includes(DASHES))
          ? `${row.header}${emptyCells(cut)}`
          : '';
      chunks.push({ text: `${header}${body}`, location });
    }

    if (end >= text.length) break;
    // A long header starts the next chunk, because text before it would cut it again.
    let next = cutsHeader && end === rowStart ? end : overlapStart(text, start, end);
    // The next chunk starts with a whole row. It starts inside one only if the row is too long for a chunk.
    let section = lastSection;
    while (starts[section]! > next) section--;
    if (group[section]!.row && next > starts[section]!) {
      if (section < lastSection) next = starts[section + 1]!;
      else if (end === starts[section]! + group[section]!.text.length) next = end;
      else if (starts[section]! > start) next = starts[section]!;
      else if (isEscaped(text, next)) next--;
    }
    start = next;
  }
  return chunks;
}

/** Keeps the rest of a row in its column. */
function emptyCells(before: string): string {
  return '| '.repeat(
    before
      .split('\n')
      .at(-1)!
      .match(/(?<!\\)\|/g)?.length ?? 0,
  );
}

/** Steps back from the end of a chunk to the start of a word, always moving forward overall. */
function overlapStart(text: string, start: number, end: number): number {
  const target = end - CHUNK_OVERLAP;
  const space = text.slice(target, end).search(/\s/);
  const next = safeCut(text, space === -1 ? target : target + space + 1);
  return next > start && next < end ? next : end;
}
