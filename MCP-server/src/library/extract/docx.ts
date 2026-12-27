import type { ExtractedSection } from '../chunker.ts';
import type { Extraction } from './index.ts';
import { OfficePackage } from './office.ts';

export async function extractDocx(path: string): Promise<Extraction> {
  const office = await OfficePackage.open(path);
  try {
    const main = await office.mainPart('word/document.xml');
    const parts = [...(await office.relations(main)).values()];
    const styles = parts.find((part) => part.type === 'styles')?.target;
    const levels = styles && office.has(styles) ? await readHeadingLevels(office, styles) : new Map();

    const reader = new BodyReader(levels);
    await office.read(main, reader);
    for (const [type, title] of [
      ['footnotes', 'Footnotes'],
      ['endnotes', 'Endnotes'],
    ]) {
      const notes = parts.find((part) => part.type === type)?.target;
      if (!notes || !office.has(notes)) continue;
      reader.headings = [title!];
      await office.read(notes, reader);
    }
    return { sections: reader.sections, warnings: [] };
  } finally {
    office.close();
  }
}

/** Heading level (0 is the highest) of each paragraph style, including inherited ones. */
async function readHeadingLevels(office: OfficePackage, part: string): Promise<Map<string, number>> {
  const levels = new Map<string, number>();
  const parents = new Map<string, string>();
  let style = '';
  await office.read(part, {
    open(name, attributes) {
      if (name === 'style') style = attributes.styleId ?? '';
      else if (name === 'basedOn') parents.set(style, attributes.val ?? '');
      else if (name === 'outlineLvl') levels.set(style, Number(attributes.val));
      else if (name === 'name') {
        const heading = /^heading (\d)$/i.exec(attributes.val ?? '');
        if (heading && !levels.has(style)) levels.set(style, Number(heading[1]) - 1);
      }
    },
  });
  for (const id of parents.keys()) {
    const seen = new Set<string>();
    let current: string | undefined = id;
    while (current && !levels.has(current) && !seen.has(current)) {
      seen.add(current);
      current = parents.get(current);
    }
    if (current && levels.has(current)) levels.set(id, levels.get(current)!);
  }
  return levels;
}

class BodyReader {
  readonly sections: ExtractedSection[] = [];
  headings: string[] = [];
  readonly #levels: Map<string, number>;
  #count = 0;
  #paragraphs: { text: string; level: number | undefined }[] = [];
  #rows: string[][] = [];
  #cells: string[][] = [];
  #runDepth = 0;
  #inText = false;
  #moved = 0;

  constructor(levels: Map<string, number>) {
    this.#levels = levels;
  }

  open(name: string, attributes: Record<string, string>): void {
    const paragraph = this.#paragraphs.at(-1);
    if (name === 'moveFrom') this.#moved++;
    else if (name === 'p') this.#paragraphs.push({ text: '', level: undefined });
    else if (name === 'tr') this.#rows.push([]);
    else if (name === 'tc') this.#cells.push([]);
    else if (name === 'r') this.#runDepth++;
    else if (name === 't') this.#inText = true;
    else if (!paragraph) return;
    else if (name === 'pStyle') paragraph.level ??= this.#levels.get(attributes.val ?? '');
    else if (name === 'outlineLvl') paragraph.level = Number(attributes.val);
    // "tab" also appears in paragraph settings, where it is not text.
    else if (this.#runDepth === 0) return;
    else if (name === 'tab') paragraph.text += '\t';
    else if (name === 'br' || name === 'cr') paragraph.text += '\n';
    else if (name === 'noBreakHyphen') paragraph.text += '-';
  }

  text(text: string): void {
    const paragraph = this.#paragraphs.at(-1);
    if (this.#inText && this.#moved === 0 && paragraph) paragraph.text += text;
  }

  close(name: string): void {
    if (name === 'moveFrom') this.#moved--;
    else if (name === 't') this.#inText = false;
    else if (name === 'r') this.#runDepth--;
    else if (name === 'p') this.#endParagraph();
    else if (name === 'tc') this.#rows.at(-1)?.push((this.#cells.pop() ?? []).join(' '));
    else if (name === 'tr') this.#add((this.#rows.pop() ?? []).join(' | '));
  }

  #endParagraph(): void {
    const { text, level } = this.#paragraphs.pop()!;
    const isHeading = level !== undefined && level < 9 && this.#cells.length === 0 && text.trim() !== '';
    if (isHeading) this.headings = [...this.headings.slice(0, level), text.trim()];
    this.#add(text);
  }

  /** Adds text to the table cell it is in, or to the document. */
  #add(text: string): void {
    if (text.replace(/[|\s]/g, '') === '') return;
    const cell = this.#cells.at(-1);
    if (cell) {
      cell.push(text.trim());
      return;
    }
    this.#count++;
    this.sections.push({
      text: `${text}\n`,
      location: {
        kind: 'section',
        headings: this.headings,
        fromParagraph: this.#count,
        toParagraph: this.#count,
      },
    });
  }
}
