import { LibraryError } from './errors.ts';
import { locatePart } from './locations.ts';
import { findCut } from './split-text.ts';
import type { Location, Section } from './types.ts';

export const PAGE_SIZE = 10_000;

export interface TextPage {
  text: string;
  page: number;
  totalPages: number;
  nextPage: number | null;
  /** Where in the file this page starts and ends. */
  from: Location;
  to: Location;
}

/** Joining the text of every page gives the full text, with nothing lost or repeated. */
export function getPage(sections: Section[], page: number): TextPage {
  const text = sections.map((section) => section.text).join('');
  const cuts = [0];
  while (cuts.at(-1)! < text.length) cuts.push(findCut(text, cuts.at(-1)!, PAGE_SIZE, ['\n', ' ']));

  const totalPages = cuts.length - 1;
  if (page > totalPages) {
    throw new LibraryError(
      'PAGE_OUT_OF_RANGE',
      `Page ${page} does not exist. This file has ${totalPages} page(s), so use a number from 1 to ${totalPages}.`,
    );
  }
  const start = cuts[page - 1]!;
  const end = cuts[page]!;
  return {
    text: text.slice(start, end),
    page,
    totalPages,
    nextPage: page < totalPages ? page + 1 : null,
    from: locateOffset(sections, start),
    to: locateOffset(sections, end - 1),
  };
}

function locateOffset(sections: Section[], offset: number): Location {
  let start = 0;
  for (const section of sections) {
    const end = start + section.text.length;
    if (offset < end) return locatePart(section, offset - start, offset - start + 1);
    start = end;
  }
  return sections.at(-1)!.location;
}
