import type { Location, Warning } from '../types.ts';

// Text inside a picture is not read. These rules decide which pictures are worth a warning. Their numbers come
// from the demo documents, see docs/hebrew-pdf-check.md.

/** A smaller picture is a logo, an icon, a portrait or a line. The smallest chart we saw takes 17% of its page. */
export const MIN_SHARE = 0.1;
/** With more letters on it, a picture is a background, or a scan that already has its text. */
const MAX_LETTERS = 20;

export interface Picture {
  /** The same for each use of one picture in a document. */
  key: string;
  /** The page, the slide, or in Word the place in the document. A picture in more than one is a logo. */
  place: number;
  /** Which part of the page or slide it covers, from 0 to 1. */
  share: number;
  /** How many letters of the document lie on it. */
  letters: number;
  location: Location;
}

/** A warning about the pictures that probably have content. `skip` tells which places have a warning already. */
export function warnAboutPictures(
  pictures: Picture[],
  skip: (location: Location) => boolean = () => false,
): Warning[] {
  const places = new Map<string, Set<number>>();
  for (const { key, place } of pictures) places.set(key, (places.get(key) ?? new Set()).add(place));
  const unread = pictures.filter(
    ({ key, share, letters, location }) =>
      share >= MIN_SHARE && letters <= MAX_LETTERS && places.get(key)!.size === 1 && !skip(location),
  );
  if (unread.length === 0) return [];
  const locations = unique(unread.map(({ location }) => location));
  return [
    {
      code: 'UNREAD_PICTURES',
      message: `${unread.length} picture(s) were not read, so what is in them cannot be found${listPlaces(locations)}`,
      count: unread.length,
      locations,
    },
  ];
}

const MAX_LISTED = 20;
const MAX_NAME = 80;

/** The places as the end of a sentence, such as ": page 1, page 4". */
export function listPlaces(locations: Location[]): string {
  const names = locations.flatMap((location) => {
    if (location.kind === 'page') return `page ${location.page}`;
    if (location.kind === 'slide') return `slide ${location.slide}`;
    return location.kind === 'section' && location.headings.length > 0
      ? shorten(location.headings.join(' > '))
      : [];
  });
  if (names.length === 0) return '';
  const more = names.length - MAX_LISTED;
  return `: ${names.slice(0, MAX_LISTED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

const shorten = (name: string) => (name.length > MAX_NAME ? `${name.slice(0, MAX_NAME)}…` : name);

/** Each page, slide or heading once. */
function unique(locations: Location[]): Location[] {
  const nameOf = (location: Location) =>
    JSON.stringify(location.kind === 'section' ? location.headings : location);
  const names = locations.map(nameOf);
  return locations.filter((_, index) => names.indexOf(names[index]!) === index);
}
