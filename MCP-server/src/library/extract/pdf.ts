import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { PDFiumLibrary, type PDFiumPage } from '@hyzyla/pdfium';
import type { RawImageMeta } from '../../ocr/types.ts';
import { LibraryError } from '../errors.ts';
import { writeTable, type TableLine } from '../tables.ts';
import type { Location, Warning } from '../types.ts';
import type { ExtractContext, ExtractTools, PendingBlock } from './context.ts';
import type { Extraction } from './index.ts';
import { findTables, type Drawing, type Fill, type FoundTable, type Rule, type Shape } from './pdf-tables.ts';
import { listPlaces, MIN_SHARE, warnAboutPictures, type Picture } from './pictures.ts';
import { countWords, lineToText, type Glyph } from './visual-order.ts';
import { otherWarning } from './warnings.ts';

const gzipAsync = promisify(gzip);

/** The parts of the pdfium C API used here. Pointers are plain numbers. */
interface Pdfium {
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(pointer: number): void;
  _FPDFText_LoadPage(page: number): number;
  _FPDFText_ClosePage(textPage: number): void;
  _FPDFText_CountChars(textPage: number): number;
  _FPDFText_GetUnicode(textPage: number, index: number): number;
  _FPDFText_IsGenerated(textPage: number, index: number): number;
  _FPDFText_IsHyphen(textPage: number, index: number): number;
  _FPDFText_HasUnicodeMapError(textPage: number, index: number): number;
  _FPDFText_GetFontSize(textPage: number, index: number): number;
  _FPDFText_GetMatrix(textPage: number, index: number, matrix: number): number;
  _FPDFText_GetCharOrigin(textPage: number, index: number, x: number, y: number): number;
  _FPDFText_GetLooseCharBox(textPage: number, index: number, rect: number): number;
  _FPDFText_GetTextObject(textPage: number, index: number): number;
  _FPDFTextObj_GetTextRenderMode(textObject: number): number;
  _FPDFPage_CountObjects(page: number): number;
  _FPDFPage_GetObject(page: number, index: number): number;
  _FPDFPageObj_GetType(object: number): number;
  _FPDFPageObj_GetBounds(object: number, left: number, bottom: number, right: number, top: number): number;
  _FPDFPageObj_GetMatrix(object: number, matrix: number): number;
  _FPDFPageObj_GetFillColor(object: number, r: number, g: number, b: number, alpha: number): number;
  _FPDFPageObj_HasTransparency(object: number): number;
  _FPDFPageObj_GetClipPath(object: number): number;
  _FPDFClipPath_CountPaths(clip: number): number;
  _FPDFClipPath_CountPathSegments(clip: number, path: number): number;
  _FPDFClipPath_GetPathSegment(clip: number, path: number, segment: number): number;
  _FPDFPath_GetDrawMode(path: number, fillMode: number, stroke: number): number;
  _FPDFPath_CountSegments(path: number): number;
  _FPDFPath_GetPathSegment(path: number, index: number): number;
  _FPDFPathSegment_GetPoint(segment: number, x: number, y: number): number;
  _FPDFPathSegment_GetType(segment: number): number;
  _FPDFPathSegment_GetClose(segment: number): number;
  _FPDF_GetPageBoundingBox(page: number, rect: number): number;
  _FPDFFormObj_CountObjects(form: number): number;
  _FPDFFormObj_GetObject(form: number, index: number): number;
  _FPDFImageObj_GetImagePixelSize(image: number, width: number, height: number): number;
  _FPDFImageObj_GetImageDataRaw(image: number, buffer: number, length: number): number;
  _FPDFImageObj_GetImageFilterCount(image: number): number;
}

type Matrix = [a: number, b: number, c: number, d: number];

const PATH_OBJECT = 2;
const IMAGE_OBJECT = 3;
const FORM_OBJECT = 5; // a group of objects
const STRAIGHT_SEGMENT = 0;
const MOVE_SEGMENT = 2;
/** A page with more is a map or a drawing, and looking for tables in it would take long. */
const MAX_SEGMENTS = 50_000;
const THIN = 3; // a filled rectangle that is a line
const MAX_GROUP_DEPTH = 8;
const MAX_CLIP_SEGMENTS = 5000;
const PREVIEW_SIZE = 300; // in pixels, to see if a page is blank
const MIN_PIXELS = 50; // less in one direction is a line or a colour gradient
const INVISIBLE_TEXT = 3; // how the text of a scan is stored
const RAISED_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹';

/** A letter with its height on the page. */
interface PlacedGlyph extends Glyph {
  baseline: number;
  fontSize: number;
  /** The middle part of the letter, from low to high. */
  middle: [number, number];
  /** Its place in the drawing order. NaN when it is not known, as inside a group. */
  order: number;
  /** Where the letter would be if the page were turned to read it. Only for sideways text. */
  sideways?: { direction: 'up' | 'down'; left: number; right: number; baseline: number };
}

/** A solid rectangle. It hides what was drawn before it. */
interface Cover {
  order: number;
  left: number;
  bottom: number;
  right: number;
  top: number;
}

/** A picture on the page, in the same units as the letters. */
interface PagePicture {
  key: string;
  left: number;
  bottom: number;
  right: number;
  top: number;
  share: number;
}

interface Line {
  glyphs: PlacedGlyph[];
  baseline: number;
  fontSize: number;
}

export async function extractPdf(path: string, tools: ExtractTools): Promise<Extraction> {
  const context = tools.context;
  const library = await PDFiumLibrary.init();
  let document;
  try {
    document = await library.loadDocument(await readFile(path));
  } catch (error) {
    const needsPassword = /password/i.test(error instanceof Error ? error.message : '');
    throw new LibraryError(
      needsPassword ? 'PASSWORD_PROTECTED' : 'EXTRACTION_FAILED',
      needsPassword
        ? 'This PDF is password-protected. Remove the password, then add it again.'
        : 'This PDF is damaged or not a valid PDF. Open it to check it, save a new copy, then add it again.',
      { cause: error },
    );
  }

  const module = (library as unknown as { module: Pdfium }).module;
  const pending: PendingBlock[] = [];
  const withoutText: Location[] = [];
  const blank = new Set<Location>();
  const pictures: Picture[] = [];
  let letters = 0;
  let unreadable = 0;
  let imageObjectFailures = 0;
  let isRtl = false;
  for (let index = 0; index < document.getPageCount(); index++) {
    const page = document.getPage(index);
    const result = readPage(module, (page as unknown as { pageIdx: number }).pageIdx, isRtl);
    isRtl = result.isRtl;
    letters += result.letters;
    unreadable += result.unreadable;
    const location: Location = { kind: 'page', page: index + 1 };
    pictures.push(...result.pictures.map((picture) => ({ ...picture, place: index, location })));
    if (result.lines.length === 0) {
      withoutText.push(location);
      // A page with a large picture is not blank, and drawing many scans would fill the memory.
      const hasPicture = result.pictures.some(({ share }) => share >= MIN_SHARE);
      if (!hasPicture && (await isBlank(page))) blank.add(location);
      if (context.ocrEnabled) {
        pending.push({
          kind: 'image',
          pending: {
            location,
            load: async () => {
              const renderPage = document.getPage(index);
              try {
                const rendered = await renderPageForOcr(renderPage, context);
                if (!rendered) throw new Error('PDF page could not be rendered for OCR');
                return rendered;
              } finally {
                renderPage.close();
              }
            },
          },
        });
      }
    } else {
      for (const line of result.lines) pending.push({ kind: 'section', section: { ...line, location } });
      if (context.ocrEnabled) {
        const pageText = result.lines
          .map(({ text }) => text)
          .join('')
          .trimEnd();
        pending.push(
          ...(await imageObjectsForPage(page, context, pageText, location, () => {
            imageObjectFailures++;
          })),
        );
      }
    }
    page.close(); // or else its pictures stay in memory
  }
  if (unreadable > letters * 0.3) {
    throw new LibraryError(
      'EXTRACTION_FAILED',
      'The fonts in this PDF do not say which letters they draw, so its text cannot be read. Export it again from the original document.',
    );
  }
  const warnings: Warning[] = [];
  // A blank page, as before a new chapter in a printed book, has nothing to warn about.
  const emptyPages = withoutText.filter((location) => !blank.has(location));
  if (!context.ocrEnabled && pending.some((block) => block.kind === 'section') && emptyPages.length > 0) {
    warnings.push({
      code: 'NO_TEXT',
      message: `No text on ${emptyPages.length} page(s), which may be scanned${listPlaces(emptyPages)}`,
      count: emptyPages.length,
      locations: emptyPages,
    });
  }
  // A page without text has its warning already.
  const skipped = new Set(withoutText);
  warnings.push(...warnAboutPictures(pictures, (location) => skipped.has(location)));
  const extraction = await tools.materialize(pending);
  if (imageObjectFailures > 0) {
    extraction.warnings.push(
      otherWarning('Some images on pages with text could not be read.', imageObjectFailures),
    );
  }
  extraction.warnings.unshift(...warnings);
  return extraction;
}

async function imageObjectsForPage(
  page: PDFiumPage,
  context: ExtractContext,
  pageText: string,
  location: Location,
  onRenderFailure: () => void,
): Promise<PendingBlock[]> {
  const pending: PendingBlock[] = [];
  for (const object of page.objects()) {
    if (object.type !== 'image') continue;
    try {
      const rendered = await object.render({
        render: async (options) => Buffer.from(options.data),
      });
      if (
        rendered.width < context.minImageSide ||
        rendered.height < context.minImageSide ||
        rendered.width * rendered.height > context.maxImagePixels
      ) {
        continue;
      }
      const rawBytes = Buffer.from(rendered.data);
      if (rawBytes.length !== rendered.width * rendered.height * 4) continue;
      pending.push({
        kind: 'image',
        pending: {
          location,
          dedupeText: pageText,
          load: async () => ({
            data: await gzipAsync(rawBytes, { level: 1 }),
            raw: {
              width: rendered.width,
              height: rendered.height,
              channels: 4,
              encoding: 'gzip',
            },
          }),
        },
      });
    } catch {
      onRenderFailure();
    }
  }
  return pending;
}

async function renderPageForOcr(
  page: PDFiumPage,
  context: ExtractContext,
): Promise<{ data: Buffer; raw: RawImageMeta } | null> {
  const { originalWidth, originalHeight } = page.getOriginalSize();
  const maxScale = Math.sqrt(context.maxImagePixels / Math.max(1, originalWidth * originalHeight));
  const scale = Math.min(context.pdfRenderScale, maxScale);
  if (!Number.isFinite(scale) || scale <= 0) return null;

  const rendered = await page.render({
    scale,
    colorSpace: 'RGBA',
    render: async (options) => Buffer.from(options.data),
  });
  if (rendered.width * rendered.height > context.maxImagePixels) return null;

  const rawBytes = Buffer.from(rendered.data);
  const expected = rendered.width * rendered.height * 4;
  if (rawBytes.length !== expected) throw new Error('Unexpected PDF render buffer size');

  return {
    data: await gzipAsync(rawBytes, { level: 1 }),
    raw: {
      width: rendered.width,
      height: rendered.height,
      channels: 4,
      encoding: 'gzip',
    },
  };
}

/** Whether nothing can be seen on a page. A small drawing of it is enough to know. */
async function isBlank(page: PDFiumPage): Promise<boolean> {
  try {
    const { originalWidth, originalHeight } = page.getOriginalSize();
    const { data } = await page.render({
      scale: Math.min(1, PREVIEW_SIZE / Math.max(originalWidth, originalHeight)),
      render: 'bitmap',
    });
    return data.length > 0 && data.every((value, index) => Math.abs(value - data[index % 4]!) < 8);
  } catch {
    return false; // a page that cannot be drawn is worth a warning, and the text of the others is fine
  }
}

function readPage(
  pdfium: Pdfium,
  page: number,
  previousIsRtl: boolean,
): {
  /** The text, and each row of a table by itself. Empty for a page without text. */
  lines: TableLine[];
  letters: number;
  unreadable: number;
  isRtl: boolean;
  pictures: Omit<Picture, 'location' | 'place'>[];
} {
  const textPage = pdfium._FPDFText_LoadPage(page);
  const memory = pdfium._malloc(32);
  const doubles = () => new DataView(pdfium.HEAPU8.buffer, memory, 32);
  const glyphs: PlacedGlyph[] = [];
  let covers: Cover[];
  let pictures: PagePicture[];
  let drawing: Drawing;
  let letters = 0;
  let unreadable = 0;
  try {
    covers = findCovers(pdfium, page, memory);
    try {
      pictures = findPictures(pdfium, page, memory);
    } catch {
      pictures = []; // the text matters more than a warning
    }
    drawing = findDrawing(pdfium, page, memory);
    const orders = new Map<number, number>();
    const needsOrder = covers.length > 0 || drawing.shapes.length > 0 || drawing.fills.length > 0;
    if (needsOrder) {
      const objects = pdfium._FPDFPage_CountObjects(page);
      for (let i = 0; i < objects; i++) orders.set(pdfium._FPDFPage_GetObject(page, i), i);
    }
    const count = pdfium._FPDFText_CountChars(textPage);
    for (let i = 0; i < count; i++) {
      // pdfium adds its own spaces and line breaks. They are worked out from the positions instead.
      if (pdfium._FPDFText_IsGenerated(textPage, i) === 1) continue;
      const code = pdfium._FPDFText_GetUnicode(textPage, i);
      const isHyphen = pdfium._FPDFText_IsHyphen(textPage, i) === 1;
      letters++;
      if (pdfium._FPDFText_HasUnicodeMapError(textPage, i) === 1 || code === 0 || code === 0xfffd) {
        unreadable++;
        continue;
      }
      if (!isHyphen && (code < 0x20 || code === 0xfffe || code === 0xffff)) continue;
      if (!pdfium._FPDFText_GetCharOrigin(textPage, i, memory, memory + 8)) continue;
      const x = doubles().getFloat64(0, true);
      const y = doubles().getFloat64(8, true);
      if (!pdfium._FPDFText_GetLooseCharBox(textPage, i, memory)) continue;
      const box = doubles();
      let left = box.getFloat32(0, true);
      let right = box.getFloat32(8, true);
      const [low, high] = [box.getFloat32(4, true), box.getFloat32(12, true)].sort((a, b) => a - b);
      let fontSize = pdfium._FPDFText_GetFontSize(textPage, i);
      let sideways: PlacedGlyph['sideways'];
      if (pdfium._FPDFText_GetMatrix(textPage, i, memory)) {
        const matrix = doubles();
        const [a, b, c, d] = [0, 4, 8, 12].map((offset) => matrix.getFloat32(offset, true)) as Matrix;
        const isUp = b * fontSize > 0;
        fontSize *= Math.hypot(c, d);
        if (Math.abs(b) > Math.abs(a) * 50 && Math.abs(c) > Math.abs(d) * 50) {
          sideways = isUp
            ? { direction: 'up', left: low!, right: high!, baseline: -x }
            : { direction: 'down', left: -high!, right: -low!, baseline: x };
        } else if (b === 0 && c !== 0 && d !== 0) {
          // The box of a slanted letter also covers its slant, which hides the gap between two words.
          const slant = c / d;
          left -= ((slant > 0 ? low! : high!) - y) * slant;
          right -= ((slant > 0 ? high! : low!) - y) * slant;
        }
      }
      fontSize = Math.abs(fontSize) || 10;

      let order = NaN;
      if (needsOrder) {
        const object = pdfium._FPDFText_GetTextObject(textPage, i);
        const isInvisible = pdfium._FPDFTextObj_GetTextRenderMode(object) === INVISIBLE_TEXT;
        if (!isInvisible) order = orders.get(object) ?? NaN;
      }
      glyphs.push({
        char: isHyphen ? '-' : String.fromCodePoint(code),
        left: Math.min(left, x),
        right: Math.max(right, left),
        baseline: y,
        fontSize,
        middle: [low! + (high! - low!) * 0.25, low! + (high! - low!) * 0.65],
        order,
        sideways,
      });
    }
  } finally {
    pdfium._free(memory);
    pdfium._FPDFText_ClosePage(textPage);
  }

  const visible = withoutHidden(glyphs, covers);
  const upright = visible.filter((glyph) => !glyph.sideways);
  const turned = (direction: 'up' | 'down') =>
    visible.flatMap((glyph) =>
      glyph.sideways?.direction === direction ? [{ ...glyph, ...glyph.sideways }] : [],
    );
  // Sideways text, such as the labels of a chart, comes after the rest of the page.
  const linesOf = (letters: PlacedGlyph[]) => mergeNeighbours(toLines(letters));
  const letterOrder = withoutRepeats(upright);
  const tables = findTables(letterOrder, drawing);
  const inTables = new Set(tables.flatMap(({ headings, rows }) => [...headings, ...rows].flat(2)));
  const outside = linesOf(letterOrder.filter((glyph) => !inTables.has(glyph)));
  const sideways = (['up', 'down'] as const).map((direction) => linesOf(withoutRepeats(turned(direction))));
  const words = countWords(
    [...outside, ...sideways.flat(), { glyphs: [...inTables] }]
      .map((line) => line.glyphs.map((glyph) => glyph.char).join(''))
      .join(' '),
  );
  // A page with only numbers continues the page before it.
  const pageIsRtl = words.rtl + words.ltr === 0 ? previousIsRtl : words.rtl >= words.ltr;
  const places = new Map(letterOrder.map((glyph, index) => [glyph, index]));
  const placeOf = (letters: PlacedGlyph[]) =>
    letters.reduce((least, glyph) => Math.min(least, places.get(glyph)!), Infinity);
  const ordered = tables
    .map((table) => ({ table, place: placeOf([...table.headings, ...table.rows].flat(2)) }))
    .sort((a, b) => a.place - b.place);
  const lines: TableLine[] = [];
  const addText = (block: Line[]) => {
    const text = linesToText(block, pageIsRtl);
    if (text !== '') lines.push({ text: `${text}\n\n` });
  };
  // A table comes where its first letter is in the file, as the lines do.
  let done = 0;
  for (const { table, place } of ordered) {
    let end = done;
    while (end < outside.length && placeOf(outside[end]!.glyphs) < place) end++;
    addText(outside.slice(done, end));
    done = end;
    for (const line of tableToLines(table, pageIsRtl, linesOf)) lines.push(line);
  }
  for (const block of [outside.slice(done), ...sideways]) addText(block);
  return {
    lines: joinText(lines),
    letters,
    unreadable,
    isRtl: pageIsRtl,
    pictures: pictures.map((picture) => ({
      key: picture.key,
      share: picture.share,
      letters:
        picture.share < MIN_SHARE
          ? 0 // it is too small to matter, and a page can have thousands
          : glyphs.filter((glyph) => glyph.char.trim() !== '' && isOnPicture(glyph, picture)).length,
    })),
  };
}

/** A page is one section, except for the rows of its tables. */
function joinText(lines: TableLine[]): TableLine[] {
  const joined: TableLine[] = [];
  for (const line of lines) {
    const last = joined.at(-1);
    if (last && !last.row && !line.row) last.text += line.text;
    else joined.push(line);
  }
  return joined;
}

function tableToLines(
  { headings, rows, spans }: FoundTable<PlacedGlyph>,
  pageIsRtl: boolean,
  linesOf: (letters: PlacedGlyph[]) => Line[],
): TableLine[] {
  const read = (letters: PlacedGlyph[]) =>
    linesToText(
      linesOf(letters).sort((a, b) => b.baseline - a.baseline),
      pageIsRtl,
    ).replace(/\s+/g, ' ');
  const heading = headings.map((parts) => parts.map(read).join(' ').trim());
  const texts = [...(heading.length > 0 ? [heading] : []), ...rows.map((row) => row.map(read))];
  // The first column is the one that is read first, on the side where the screen starts the table.
  const isRtl = tableIsRtl(texts.flat().join(' ')) ?? pageIsRtl;
  const bodyStart = texts.length - rows.length;
  // The text of a joined cell is in the first of its columns, which is on the right in Hebrew.
  const turned = texts.map((row, index) => {
    const result = row.map(() => '');
    for (const [column, text] of row.entries()) {
      if (text !== '') result[column + (spans[index - bodyStart]?.[column] ?? 1) - 1] = text;
    }
    return result.reverse();
  });
  return writeTable({
    rows: isRtl ? turned : texts,
    headerRows: heading.length > 0 ? 1 : 0,
    isRightToLeft: true,
  });
}

/** As textDirection in barbot/src/format.ts. Undefined without letters. */
function tableIsRtl(text: string): boolean | undefined {
  const hebrew = text.match(/[\u05D0-\u05EA]/g)?.length ?? 0;
  const latin = text.match(/[a-z]/gi)?.length ?? 0;
  return hebrew + latin === 0 ? undefined : hebrew > 0 && hebrew >= latin / 2;
}

/**
 * Drops words and numbers that are drawn again at almost the same place, as a shadow or to look bold.
 * All letters of a word must repeat, because a button over a line can share one letter with it by chance.
 */
function withoutRepeats(glyphs: PlacedGlyph[]): PlacedGlyph[] {
  const words: PlacedGlyph[][] = [];
  let last: PlacedGlyph | undefined;
  for (const glyph of glyphs) {
    const gap = last ? Math.max(glyph.left - last.right, last.left - glyph.right) : Infinity;
    const isSameWord =
      last !== undefined &&
      glyph.char.trim() !== '' &&
      last.char.trim() !== '' &&
      gap < glyph.fontSize * 0.2 &&
      Math.abs(last.baseline - glyph.baseline) < 0.5;
    if (isSameWord) words.at(-1)!.push(glyph);
    else words.push([glyph]);
    last = glyph;
  }

  const seen = new Map<string, PlacedGlyph[]>();
  const placeOf = (glyph: PlacedGlyph, move = 0) => `${glyph.char} ${Math.round(glyph.baseline / 8) + move}`;
  const isRepeat = (glyph: PlacedGlyph) =>
    [-1, 0, 1].some((move) =>
      seen
        .get(placeOf(glyph, move))
        ?.some(
          (other) =>
            Math.abs(other.fontSize - glyph.fontSize) < 0.5 &&
            Math.abs(other.baseline - glyph.baseline) < glyph.fontSize * 0.25 &&
            overlaps(glyph, other),
        ),
    );
  const kept: PlacedGlyph[] = [];
  for (const word of words) {
    if (word.every(isRepeat)) continue;
    for (const glyph of word) {
      kept.push(glyph);
      const place = placeOf(glyph);
      const others = seen.get(place);
      if (others) others.push(glyph);
      else seen.set(place, [glyph]);
    }
  }
  return kept;
}

/** Whether two letters lie on top of each other, and do not only touch. */
function overlaps(a: PlacedGlyph, b: PlacedGlyph): boolean {
  const width = Math.min(a.right - a.left, b.right - b.left);
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > width * 0.45;
}

function toLines(glyphs: PlacedGlyph[]): Line[] {
  const lines: Line[] = [];
  let current: Line | undefined;
  for (const glyph of glyphs) {
    const { baseline, fontSize } = glyph;
    if (!current || Math.abs(current.baseline - baseline) > Math.max(current.fontSize, fontSize) * 0.4) {
      current = { glyphs: [], baseline, fontSize };
      lines.push(current);
    }
    current.glyphs.push(glyph);
    current.fontSize = Math.max(current.fontSize, fontSize);
  }
  return lines.flatMap(splitOverprinted);
}

/** Takes the text of a button out of the line that it covers. The two are almost at the same height. */
function splitOverprinted(line: Line): Line[] {
  const levels: PlacedGlyph[][] = [];
  for (const glyph of line.glyphs) {
    const level = levels.find(([first]) => Math.abs(first!.baseline - glyph.baseline) < 0.5);
    if (level) level.push(glyph);
    else levels.push([glyph]);
  }
  if (levels.length === 1) return [line];
  const main = levels.reduce((longest, level) => (level.length > longest.length ? level : longest));
  const covering = levels.filter((level) => level !== main && isOnTop(level, main));
  const rest = line.glyphs.filter((glyph) => !covering.some((level) => level.includes(glyph)));
  return [rest, ...covering].map((glyphs) => ({
    glyphs,
    baseline: glyphs[0]!.baseline,
    fontSize: glyphs.reduce((max, glyph) => Math.max(max, glyph.fontSize), 0),
  }));
}

function linesToText(lines: Line[], pageIsRtl: boolean): string {
  let text = '';
  let previous: Line | undefined;
  for (const line of lines) {
    markRaisedNumbers(line);
    const lineText = lineToText(line.glyphs, line.fontSize, pageIsRtl);
    if (lineText === '') continue;
    if (previous) {
      const distance = previous.baseline - line.baseline;
      text += distance > Math.max(previous.fontSize, line.fontSize) * 1.9 ? '\n\n' : '\n';
    }
    text += lineText;
    previous = line;
  }
  return text;
}

/**
 * Some programs correct a page by drawing a box over the old text and writing the new text on top, so the
 * file has both. A box counts only when old and new letters are in the same place, because the PDF does not
 * always say when a box is see-through or switched off.
 */
function withoutHidden(glyphs: PlacedGlyph[], covers: Cover[]): PlacedGlyph[] {
  const isInside = (glyph: PlacedGlyph, cover: Cover) => {
    const x = (glyph.left + glyph.right) / 2;
    const [low, high] = glyph.middle;
    return x > cover.left && x < cover.right && low > cover.bottom && high < cover.top;
  };
  const corrections = covers.filter((cover) => {
    const inside = glyphs.filter((glyph) => glyph.char.trim() !== '' && isInside(glyph, cover));
    // Letters are compared by the square of 4 points that their middle is in, which is less than most letters.
    const placeOf = (glyph: PlacedGlyph, move = 0) => {
      const y = (glyph.middle[0] + glyph.middle[1]) / 2;
      return `${Math.round((glyph.left + glyph.right) / 8) + move} ${Math.round(y / 4)}`;
    };
    const later = inside.filter((glyph) => glyph.order > cover.order);
    const places = new Set(later.flatMap((glyph) => [-1, 0, 1].map((move) => placeOf(glyph, move))));
    return places.size > 0 && inside.some((glyph) => glyph.order < cover.order && places.has(placeOf(glyph)));
  });
  if (corrections.length === 0) return glyphs;
  return glyphs.filter(
    (glyph) => !corrections.some((cover) => glyph.order < cover.order && isInside(glyph, cover)),
  );
}

/** Finds the straight lines and the coloured rectangles of a page, also inside groups. */
function findDrawing(pdfium: Pdfium, page: number, memory: number): Drawing {
  const rules: Rule[] = [];
  const fills: Fill[] = [];
  const shapes: Shape[] = [];
  let segmentsLeft = MAX_SEGMENTS;
  const view = () => new DataView(pdfium.HEAPU8.buffer, memory, 32);
  type Point = { x: number; y: number };

  const addRule = (a: Point, b: Point, order: number) => {
    const [width, height] = [Math.abs(a.x - b.x), Math.abs(a.y - b.y)];
    if (width < 0.5 && height > 1) {
      rules.push({
        isVertical: true,
        at: (a.x + b.x) / 2,
        from: Math.min(a.y, b.y),
        to: Math.max(a.y, b.y),
        order,
      });
    } else if (height < 0.5 && width > 1) {
      rules.push({
        isVertical: false,
        at: (a.y + b.y) / 2,
        from: Math.min(a.x, b.x),
        to: Math.max(a.x, b.x),
        order,
      });
    }
  };
  const visit = (object: number, outer: number[], depth: number, order: number): void => {
    const type = pdfium._FPDFPageObj_GetType(object);
    if (type !== PATH_OBJECT && type !== FORM_OBJECT) return;
    if (segmentsLeft <= 0 || !pdfium._FPDFPageObj_GetMatrix(object, memory)) return;
    const matrix = combine(
      Array.from({ length: 6 }, (_, i) => view().getFloat32(i * 4, true)),
      outer,
    );
    if (type === FORM_OBJECT) {
      if (depth === MAX_GROUP_DEPTH) return;
      const count = pdfium._FPDFFormObj_CountObjects(object);
      for (let i = 0; i < count; i++)
        visit(pdfium._FPDFFormObj_GetObject(object, i), matrix, depth + 1, order);
      return;
    }
    if (!pdfium._FPDFPath_GetDrawMode(object, memory, memory + 4)) return;
    const [isFilled, isStroked] = [view().getInt32(0, true) !== 0, view().getInt32(4, true) !== 0];
    if (!isFilled && !isStroked) return;
    let color = 0;
    if (isFilled) {
      if (!pdfium._FPDFPageObj_GetFillColor(object, memory, memory + 4, memory + 8, memory + 12)) return;
      const [red, green, blue, alpha] = [0, 4, 8, 12].map((offset) => view().getUint32(offset, true));
      if (alpha! < 128 && !isStroked) return; // a shadow, or it cannot be seen
      color = (red! << 16) | (green! << 8) | blue!;
    }
    // One path can have the borders of a whole table.
    const count = pdfium._FPDFPath_CountSegments(object);
    segmentsLeft -= count;
    if (segmentsLeft < 0) return;
    let shape: Point[] = [];
    let isStraight = true;
    const finish = () => {
      const xs = shape.map(({ x }) => x);
      const ys = shape.map(({ y }) => y);
      const isBox =
        isStraight &&
        shape.length >= 4 &&
        shape.length <= 5 &&
        shape.slice(1).every(({ x, y }, i) => Math.abs(x - xs[i]!) < 0.1 || Math.abs(y - ys[i]!) < 0.1);
      const isRound = !isStraight && shape.length < 500;
      if (isFilled && (isBox || isRound)) {
        const [left, right] = [Math.min(...xs), Math.max(...xs)];
        const [bottom, top] = [Math.min(...ys), Math.max(...ys)];
        if (isRound) shapes.push({ left, right, bottom, top, order });
        const [x, y] = [(left + right) / 2, (bottom + top) / 2];
        if (isRound) {
          // Only its place matters.
        } else if (right - left < THIN && top - bottom > THIN)
          addRule({ x, y: bottom }, { x, y: top }, order);
        else if (top - bottom < THIN && right - left > THIN) addRule({ x: left, y }, { x: right, y }, order);
        else if (right - left > THIN) fills.push({ left, right, bottom, top, color, order });
      }
      shape = [];
      isStraight = true;
    };
    for (let i = 0; i < count; i++) {
      const segment = pdfium._FPDFPath_GetPathSegment(object, i);
      if (!pdfium._FPDFPathSegment_GetPoint(segment, memory, memory + 4)) continue;
      const move = [1, 0, 0, 1, view().getFloat32(0, true), view().getFloat32(4, true)];
      const [, , , , x, y] = combine(move, matrix) as [number, number, number, number, number, number];
      const kind = pdfium._FPDFPathSegment_GetType(segment);
      if (kind === MOVE_SEGMENT) finish();
      else if (kind !== STRAIGHT_SEGMENT) isStraight = false;
      const previous = shape.at(-1);
      if (isStroked && kind === STRAIGHT_SEGMENT && previous) addRule(previous, { x, y }, order);
      shape.push({ x, y });
      if (isStroked && pdfium._FPDFPathSegment_GetClose(segment)) addRule({ x, y }, shape[0]!, order);
    }
    finish();
  };
  const count = pdfium._FPDFPage_CountObjects(page);
  for (let i = 0; i < count; i++) visit(pdfium._FPDFPage_GetObject(page, i), [1, 0, 0, 1, 0, 0], 0, i);
  return segmentsLeft < 0 ? { rules: [], fills: [], shapes: [] } : { rules, fills, shapes };
}

/** Finds the solid rectangles of a page. */
function findCovers(pdfium: Pdfium, page: number, memory: number): Cover[] {
  const covers: Cover[] = [];
  const view = () => new DataView(pdfium.HEAPU8.buffer, memory, 32);
  const count = pdfium._FPDFPage_CountObjects(page);
  for (let order = 0; order < count; order++) {
    const object = pdfium._FPDFPage_GetObject(page, order);
    if (pdfium._FPDFPageObj_GetType(object) !== PATH_OBJECT) continue;
    // A clipped rectangle may hide less than its size says, so it is not used.
    const clip = pdfium._FPDFPageObj_GetClipPath(object);
    if (clip !== 0 && pdfium._FPDFClipPath_CountPaths(clip) > 0) continue;
    if (!pdfium._FPDFPath_GetDrawMode(object, memory, memory + 4)) continue;
    if (view().getInt32(0, true) === 0) continue; // only an outline
    if (!pdfium._FPDFPageObj_GetFillColor(object, memory, memory + 4, memory + 8, memory + 12)) continue;
    if (view().getUint32(12, true) !== 255 || pdfium._FPDFPageObj_HasTransparency(object)) continue;
    if (!isUprightRectangle(pdfium, object, memory)) continue;
    if (!pdfium._FPDFPageObj_GetBounds(object, memory, memory + 4, memory + 8, memory + 12)) continue;
    const [left, bottom, right, top] = [0, 4, 8, 12].map((offset) => view().getFloat32(offset, true));
    covers.push({ order, left: left!, bottom: bottom!, right: right!, top: top! });
  }
  return covers;
}

function isOnPicture(glyph: PlacedGlyph, picture: PagePicture): boolean {
  const x = (glyph.left + glyph.right) / 2;
  const y = (glyph.middle[0] + glyph.middle[1]) / 2;
  return x > picture.left && x < picture.right && y > picture.bottom && y < picture.top;
}

/** Finds the pictures of a page, also inside groups. */
function findPictures(pdfium: Pdfium, page: number, memory: number): PagePicture[] {
  const pictures: PagePicture[] = [];
  const view = () => new DataView(pdfium.HEAPU8.buffer, memory, 32);
  const floats = (count: number) => Array.from({ length: count }, (_, i) => view().getFloat32(i * 4, true));
  if (!pdfium._FPDF_GetPageBoundingBox(page, memory)) return [];
  const [pageLeft, pageTop, pageRight, pageBottom] = floats(4) as [number, number, number, number];
  const pageArea = (pageRight - pageLeft) * (pageTop - pageBottom);
  if (!(pageArea > 0)) return [];

  const visit = (object: number, outer: number[], depth: number): void => {
    const type = pdfium._FPDFPageObj_GetType(object);
    if (type !== IMAGE_OBJECT && type !== FORM_OBJECT) return;
    if (!pdfium._FPDFPageObj_GetMatrix(object, memory)) return;
    const [a, b, c, d, e, f] = combine(floats(6), outer) as [number, number, number, number, number, number];
    if (type === FORM_OBJECT) {
      if (depth === MAX_GROUP_DEPTH) return;
      const count = pdfium._FPDFFormObj_CountObjects(object);
      for (let i = 0; i < count; i++) {
        visit(pdfium._FPDFFormObj_GetObject(object, i), [a, b, c, d, e, f], depth + 1);
      }
      return;
    }
    if (!pdfium._FPDFImageObj_GetImagePixelSize(object, memory, memory + 4)) return;
    const [width, height] = [view().getUint32(0, true), view().getUint32(4, true)];
    if (width < MIN_PIXELS || height < MIN_PIXELS) return;
    // The matrix says where the corners of the picture are. What is outside the page, or was cropped, cannot
    // be seen.
    const [clipLeft, clipBottom, clipRight, clipTop] = findClip(pdfium, object, outer, memory);
    const left = Math.max(pageLeft, clipLeft, e + Math.min(0, a) + Math.min(0, c));
    const right = Math.min(pageRight, clipRight, e + Math.max(0, a) + Math.max(0, c));
    const bottom = Math.max(pageBottom, clipBottom, f + Math.min(0, b) + Math.min(0, d));
    const top = Math.min(pageTop, clipTop, f + Math.max(0, b) + Math.max(0, d));
    if (right <= left || top <= bottom) return;
    const share = ((right - left) * (top - bottom)) / pageArea;
    pictures.push({
      key: `${width}x${height} ${contentKey(pdfium, object)}`,
      left,
      bottom,
      right,
      top,
      share,
    });
  };
  const count = pdfium._FPDFPage_CountObjects(page);
  for (let i = 0; i < count; i++) visit(pdfium._FPDFPage_GetObject(page, i), [1, 0, 0, 1, 0, 0], 0);
  return pictures;
}

/**
 * Different compressed pictures practically never have the same number of bytes. Others of the same size always
 * do, so their content is compared.
 */
function contentKey(pdfium: Pdfium, image: number): string {
  const bytes = pdfium._FPDFImageObj_GetImageDataRaw(image, 0, 0);
  if (pdfium._FPDFImageObj_GetImageFilterCount(image) > 0) return `${bytes}`;
  const buffer = pdfium._malloc(bytes);
  if (buffer === 0) return `${bytes}`;
  try {
    pdfium._FPDFImageObj_GetImageDataRaw(image, buffer, bytes);
    return createHash('sha1')
      .update(pdfium.HEAPU8.subarray(buffer, buffer + bytes))
      .digest('hex');
  } finally {
    pdfium._free(buffer);
  }
}

/** The part of the page in which an object may be seen, as left, bottom, right and top. */
function findClip(
  pdfium: Pdfium,
  object: number,
  outer: number[],
  memory: number,
): [number, number, number, number] {
  const seen: [number, number, number, number] = [-Infinity, -Infinity, Infinity, Infinity];
  const clip = pdfium._FPDFPageObj_GetClipPath(object);
  const paths = clip === 0 ? 0 : pdfium._FPDFClipPath_CountPaths(clip);
  for (let path = 0; path < paths; path++) {
    const [xs, ys]: [number[], number[]] = [[], []];
    const segments = Math.min(pdfium._FPDFClipPath_CountPathSegments(clip, path), MAX_CLIP_SEGMENTS);
    for (let i = 0; i < segments; i++) {
      const segment = pdfium._FPDFClipPath_GetPathSegment(clip, path, i);
      if (!pdfium._FPDFPathSegment_GetPoint(segment, memory, memory + 4)) continue;
      const point = new DataView(pdfium.HEAPU8.buffer, memory, 8);
      const move = [1, 0, 0, 1, point.getFloat32(0, true), point.getFloat32(4, true)];
      const [, , , , x, y] = combine(move, outer) as [number, number, number, number, number, number];
      xs.push(x);
      ys.push(y);
    }
    if (xs.length === 0) continue;
    seen[0] = Math.max(seen[0], Math.min(...xs));
    seen[1] = Math.max(seen[1], Math.min(...ys));
    seen[2] = Math.min(seen[2], Math.max(...xs));
    seen[3] = Math.min(seen[3], Math.max(...ys));
  }
  return seen;
}

/** The matrix that does what both do, first the inner and then the outer one. */
function combine(inner: number[], outer: number[]): number[] {
  const [a, b, c, d, e, f] = inner as [number, number, number, number, number, number];
  const [A, B, C, D, E, F] = outer as [number, number, number, number, number, number];
  return [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];
}

function isUprightRectangle(pdfium: Pdfium, path: number, memory: number): boolean {
  const segments = pdfium._FPDFPath_CountSegments(path);
  if (segments < 4 || segments > 5) return false;
  const view = () => new DataView(pdfium.HEAPU8.buffer, memory, 32);
  if (!pdfium._FPDFPageObj_GetMatrix(path, memory)) return false;
  if (view().getFloat32(4, true) !== 0 || view().getFloat32(8, true) !== 0) return false; // turned
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < segments; i++) {
    pdfium._FPDFPathSegment_GetPoint(pdfium._FPDFPath_GetPathSegment(path, i), memory, memory + 4);
    points.push({ x: view().getFloat32(0, true), y: view().getFloat32(4, true) });
  }
  // Each side is horizontal or vertical, and all four corners are there.
  const corners = new Set(points.map(({ x, y }) => `${x} ${y}`));
  const widths = new Set(points.map(({ x }) => x));
  const heights = new Set(points.map(({ y }) => y));
  const sides = points.slice(1).every(({ x, y }, i) => (x === points[i]!.x) !== (y === points[i]!.y));
  return corners.size === 4 && widths.size === 2 && heights.size === 2 && sides;
}

/** Turns small raised numbers into raised digits (²⁷), so that a footnote does not become part of a year. */
function markRaisedNumbers(line: Line): void {
  const glyphs = line.glyphs.filter((glyph) => glyph.char.trim() !== '').sort((a, b) => a.left - b.left);
  const isAlike = (a: PlacedGlyph, b: PlacedGlyph) =>
    Math.abs(a.baseline - b.baseline) < 0.5 && Math.abs(a.fontSize - b.fontSize) < 0.5;

  for (let start = 0, end; start < glyphs.length; start = end) {
    const first = glyphs[start]!;
    end = start + 1;
    while (end < glyphs.length && isAlike(first, glyphs[end]!)) end++;
    const run = glyphs.slice(start, end);
    // Other raised text, such as "(1)" or "th", is clear as it is.
    if (!/^[0-9]+(?:[,\-–*]+[0-9]+)*[,*]*$/.test(run.map((glyph) => glyph.char).join(''))) continue;

    const isRaisedFrom = (neighbour: PlacedGlyph | undefined, gap: number) =>
      neighbour !== undefined &&
      gap < neighbour.fontSize * 0.2 &&
      first.fontSize < neighbour.fontSize * 0.8 &&
      first.baseline - neighbour.baseline > neighbour.fontSize * 0.15;
    const [previous, next] = [glyphs[start - 1], glyphs[end]];
    if (
      isRaisedFrom(previous, first.left - (previous?.right ?? 0)) ||
      isRaisedFrom(next, (next?.left ?? 0) - run.at(-1)!.right)
    ) {
      for (const glyph of run) glyph.char = RAISED_DIGITS[Number(glyph.char)] ?? glyph.char;
    }
  }
}

/** Whether text is printed over other text, as a button that floats over the last line of a web page. */
function isOnTop(glyphs: PlacedGlyph[], others: PlacedGlyph[]): boolean {
  // Vowel points and accents are always on top of a letter.
  const isLetter = (glyph: PlacedGlyph) => !/^[\s\p{M}]*$/u.test(glyph.char);
  const letters = glyphs.filter(isLetter);
  const covered = letters.filter((letter) =>
    others.some((other) => isLetter(other) && overlaps(letter, other)),
  );
  // One or two can be a sign that touches a letter.
  return covered.length > 2 && covered.length > letters.length * 0.3;
}

/**
 * Joins parts of one printed line that were drawn at different times, such as a bold word.
 * Parts that are far apart stay separate, because they are probably columns.
 */
function mergeNeighbours(lines: Line[]): Line[] {
  const result: (Line & { left: number; right: number })[] = [];
  for (const line of lines) {
    const visible = line.glyphs.filter((glyph) => glyph.char.trim() !== '');
    if (visible.length === 0) continue;
    const left = visible.reduce((min, glyph) => Math.min(min, glyph.left), Infinity);
    const right = visible.reduce((max, glyph) => Math.max(max, glyph.right), -Infinity);
    const neighbour = result.find(
      (other) =>
        Math.abs(other.baseline - line.baseline) < Math.min(other.fontSize, line.fontSize) * 0.3 &&
        Math.max(left - other.right, other.left - right) < Math.max(other.fontSize, line.fontSize) * 1.2 &&
        !isOnTop(visible, other.glyphs),
    );
    if (neighbour) {
      neighbour.glyphs = neighbour.glyphs.concat(line.glyphs);
      neighbour.left = Math.min(neighbour.left, left);
      neighbour.right = Math.max(neighbour.right, right);
      neighbour.fontSize = Math.max(neighbour.fontSize, line.fontSize);
    } else {
      result.push({ ...line, left, right });
    }
  }
  return result;
}
