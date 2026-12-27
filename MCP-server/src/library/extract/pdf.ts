import { readFile } from 'node:fs/promises';
import { PDFiumLibrary } from '@hyzyla/pdfium';
import type { ExtractedSection } from '../chunker.ts';
import { LibraryError } from '../errors.ts';
import type { Extraction } from './index.ts';
import { countWords, lineToText, type Glyph } from './visual-order.ts';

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
}

interface Line {
  glyphs: Glyph[];
  baseline: number;
  fontSize: number;
}

export async function extractPdf(path: string): Promise<Extraction> {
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
  const sections: ExtractedSection[] = [];
  const emptyPages: number[] = [];
  let letters = 0;
  let unreadable = 0;
  for (let index = 0; index < document.getPageCount(); index++) {
    const page = document.getPage(index);
    const result = readPage(module, (page as unknown as { pageIdx: number }).pageIdx);
    letters += result.letters;
    unreadable += result.unreadable;
    if (result.text === '') emptyPages.push(index + 1);
    else sections.push({ text: `${result.text}\n\n`, location: { kind: 'page', page: index + 1 } });
  }
  if (unreadable > letters * 0.3) {
    throw new LibraryError(
      'EXTRACTION_FAILED',
      'The fonts in this PDF do not say which letters they draw, so its text cannot be read. Export it again from the original document.',
    );
  }
  const warnings =
    sections.length > 0 && emptyPages.length > 0
      ? [
          `No text on ${emptyPages.length} page(s), which may be scanned: ${emptyPages.slice(0, 20).join(', ')}`,
        ]
      : [];
  return { sections, warnings };
}

function readPage(pdfium: Pdfium, page: number): { text: string; letters: number; unreadable: number } {
  const textPage = pdfium._FPDFText_LoadPage(page);
  const memory = pdfium._malloc(32);
  const doubles = () => new DataView(pdfium.HEAPU8.buffer, memory, 32);
  const lines: Line[] = [];
  let letters = 0;
  let unreadable = 0;
  try {
    const count = pdfium._FPDFText_CountChars(textPage);
    let current: Line | undefined;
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
      const left = box.getFloat32(0, true);
      const right = box.getFloat32(8, true);
      let fontSize = pdfium._FPDFText_GetFontSize(textPage, i);
      if (pdfium._FPDFText_GetMatrix(textPage, i, memory)) {
        const matrix = doubles();
        fontSize *= Math.hypot(matrix.getFloat32(8, true), matrix.getFloat32(12, true));
      }
      fontSize = Math.abs(fontSize) || 10;

      const char = isHyphen ? '-' : String.fromCodePoint(code);
      const glyph = { char, left: Math.min(left, x), right: Math.max(right, left) };
      if (!current || Math.abs(current.baseline - y) > Math.max(current.fontSize, fontSize) * 0.4) {
        current = { glyphs: [], baseline: y, fontSize };
        lines.push(current);
      }
      current.glyphs.push(glyph);
      current.fontSize = Math.max(current.fontSize, fontSize);
    }
  } finally {
    pdfium._free(memory);
    pdfium._FPDFText_ClosePage(textPage);
  }

  const merged = mergeNeighbours(lines);
  const words = countWords(merged.map((line) => line.glyphs.map((glyph) => glyph.char).join('')).join(' '));
  const pageIsRtl = words.rtl >= words.ltr;
  let text = '';
  let previous: Line | undefined;
  for (const line of merged) {
    const lineText = lineToText(line.glyphs, line.fontSize, pageIsRtl);
    if (lineText === '') continue;
    if (previous) {
      const distance = previous.baseline - line.baseline;
      text += distance > Math.max(previous.fontSize, line.fontSize) * 1.9 ? '\n\n' : '\n';
    }
    text += lineText;
    previous = line;
  }
  return { text, letters, unreadable };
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
        Math.max(left - other.right, other.left - right) < Math.max(other.fontSize, line.fontSize) * 1.2,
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
