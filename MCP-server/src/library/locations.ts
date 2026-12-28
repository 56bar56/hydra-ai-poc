import type { Location, Section } from './types.ts';

/** Users see this name, and the UI opens a source by it. Two places in a file have the same name only if their headings are all equal. */
export function namePlace(location: Location, fileName: string) {
  switch (location.kind) {
    case 'page':
      return { kind: 'page' as const, value: String(location.page) };
    case 'slide':
      return { kind: 'slide' as const, value: String(location.slide) };
    case 'sheet':
      return { kind: 'sheet' as const, value: location.sheet };
    case 'section':
    case 'lines':
      // Text without a heading is named after its file.
      return { kind: 'section' as const, value: location.headings?.join(' > ') || fileName };
  }
}

/** Where a piece of a section is. Only text files need to look inside the section. */
export function locatePart(section: Section, start: number, end: number): Location {
  if (section.location.kind !== 'lines') return section.location;
  const from = section.location.from + countNewlines(section.text, 0, start);
  // A line break at the very end still belongs to the line before it.
  const to = from + countNewlines(section.text, start, Math.max(start, end - 1));
  return { ...section.location, from, to };
}

function countNewlines(text: string, start: number, end: number): number {
  let count = 0;
  for (let i = text.indexOf('\n', start); i !== -1 && i < end; i = text.indexOf('\n', i + 1)) count++;
  return count;
}

/** True when two neighbouring sections may share a chunk. */
export function canMerge(a: Location, b: Location): boolean {
  if (a.kind === 'lines' && b.kind === 'lines') return sameHeadings(a.headings, b.headings);
  if (a.kind === 'page' && b.kind === 'page') return a.page === b.page;
  if (a.kind === 'slide' && b.kind === 'slide') return a.slide === b.slide;
  if (a.kind === 'sheet' && b.kind === 'sheet') return a.sheet === b.sheet;
  if (a.kind === 'section' && b.kind === 'section') {
    return sameHeadings(a.headings, b.headings);
  }
  return false;
}

function sameHeadings(a: string[] = [], b: string[] = []): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The range from one location to a later one that {@link canMerge} accepts. */
export function mergeLocations(a: Location, b: Location): Location {
  if (a.kind === 'lines' && b.kind === 'lines') return { ...a, to: b.to };
  if (a.kind === 'sheet' && b.kind === 'sheet') return { ...a, toRow: b.toRow };
  if (a.kind === 'section' && b.kind === 'section') return { ...a, toParagraph: b.toParagraph };
  return a;
}
