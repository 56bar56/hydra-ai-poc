import type { ExtractedSection } from '../chunker.ts';
import { writeTable, type Table, type TableLine } from '../tables.ts';
import type { Extraction } from './index.ts';
import { OfficePackage } from './office.ts';
import { warnAboutPictures } from './pictures.ts';

export async function extractDocx(path: string): Promise<Extraction> {
  const office = await OfficePackage.open(path);
  try {
    const main = await office.mainPart('word/document.xml');
    const relations = await office.relations(main);
    const parts = [...relations.values()];
    const styles = parts.find((part) => part.type === 'styles')?.target;
    const levels = styles && office.has(styles) ? await readHeadingLevels(office, styles) : new Map();

    const reader = new BodyReader(levels);
    await office.read(main, reader);
    const pictures = reader.pictures.map(({ relation, area, headings, paragraph }, place) => ({
      place,
      key: office.contentKey(relations.get(relation)?.target ?? relation),
      share: area / reader.pageArea,
      letters: 0,
      location: { kind: 'section' as const, headings, fromParagraph: paragraph, toParagraph: paragraph },
    }));
    const warnings = warnAboutPictures(pictures);
    for (const [type, title] of [
      ['footnotes', 'Footnotes'],
      ['endnotes', 'Endnotes'],
    ]) {
      const notes = parts.find((part) => part.type === type)?.target;
      if (!notes || !office.has(notes)) continue;
      reader.headings = [title!];
      await office.read(notes, reader);
    }
    return { sections: reader.sections, warnings };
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

/** Word measures pages in twentieths of a point and pictures in EMU. There are 12,700 EMU in a point. */
const EMU_PER_TWIP = 635;
const A4 = 11_906 * 16_838;
/** An object is, for example, a part of an Excel sheet. Word keeps a picture of it. */
const PICTURES = new Set(['drawing', 'pict', 'object']);

const OLD_SETTINGS = new Set(['tblPrChange', 'trPrChange', 'tcPrChange']);

class BodyReader {
  readonly sections: ExtractedSection[] = [];
  headings: string[] = [];
  readonly pictures: { relation: string; area: number; headings: string[]; paragraph: number }[] = [];
  #pageSize = 0;
  #picture: { relations: string[]; area: number; isDecoration: boolean } | undefined;
  readonly #levels: Map<string, number>;
  #count = 0;
  #paragraphs: { text: string; level: number | undefined }[] = [];
  /** The open tables. A table can be in a cell of another one. */
  #tables: Table[] = [];
  #cells: { texts: string[]; span: number }[] = [];
  #runDepth = 0;
  #inText = false;
  #moved = 0;
  /** In settings from before a tracked change. */
  #oldSettings = 0;

  constructor(levels: Map<string, number>) {
    this.#levels = levels;
  }

  /** Of the largest page, in square EMU. */
  get pageArea(): number {
    return (this.#pageSize || A4) * EMU_PER_TWIP ** 2;
  }

  open(name: string, attributes: Record<string, string>): void {
    this.#openPicture(name, attributes);
    const paragraph = this.#paragraphs.at(-1);
    const table = this.#tables.at(-1);
    const cell = this.#cells.at(-1);
    // Text that was moved or deleted while changes were tracked.
    if (OLD_SETTINGS.has(name)) this.#oldSettings++;
    if (this.#oldSettings > 0) return;
    if (name === 'moveFrom') this.#moved++;
    else if (name === 'p') this.#paragraphs.push({ text: '', level: undefined });
    else if (name === 'tbl') this.#tables.push({ rows: [], headerRows: 0, isRightToLeft: false });
    else if (name === 'bidiVisual' && table) table.isRightToLeft = isOn(attributes);
    else if (name === 'tr') table?.rows.push([]);
    else if (name === 'tblHeader' && table && isOn(attributes)) {
      // Only the rows at the top. Word ignores the mark on other rows.
      if (table.headerRows === table.rows.length - 1) table.headerRows++;
    }
    // Columns that a row leaves empty at its start.
    else if (name === 'gridBefore') this.#addEmptyCells(Number(attributes.val));
    else if (name === 'tc') {
      this.#cells.push({ texts: [], span: 1 });
    } else if (name === 'gridSpan' && cell) cell.span = Number(attributes.val);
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
    if (OLD_SETTINGS.has(name)) this.#oldSettings--;
    if (PICTURES.has(name)) this.#endPicture();
    if (name === 'moveFrom') this.#moved--;
    else if (name === 't') this.#inText = false;
    else if (name === 'r') this.#runDepth--;
    else if (name === 'p') this.#endParagraph();
    else if (name === 'tc') {
      const { texts, span } = this.#cells.pop()!;
      this.#tables.at(-1)?.rows.at(-1)?.push(texts.join(' '));
      this.#addEmptyCells(span - 1);
    } else if (name === 'tbl') this.#endTable();
  }

  #addEmptyCells(count: number): void {
    // Word allows 63 columns.
    const cells = Array.from({ length: Math.max(0, Math.min(count, 63)) || 0 }, () => '');
    this.#tables
      .at(-1)
      ?.rows.at(-1)
      ?.push(...cells);
  }

  #endTable(): void {
    const table = this.#tables.pop()!;
    const cell = this.#cells.at(-1);
    if (!cell) {
      for (const line of writeTable(table)) this.#addSection(line);
      return;
    }
    // A table in a cell of another one becomes text.
    for (const row of table.rows) this.#add(row.filter((text) => text !== '').join(' | '));
  }

  #openPicture(name: string, attributes: Record<string, string>): void {
    if (name === 'pgSz') {
      this.#pageSize = Math.max(this.#pageSize, Number(attributes.w) * Number(attributes.h) || 0);
    } else if (PICTURES.has(name)) {
      this.#picture = { relations: [], area: 0, isDecoration: false };
    }
    const picture = this.#picture;
    if (!picture) return;
    // A picture behind the text is a background or a watermark.
    if (name === 'anchor' && attributes.behindDoc === '1') picture.isDecoration = true;
    else if (name === 'decorative' && attributes.val === '1') picture.isDecoration = true;
    else if (name === 'extent') picture.area = Number(attributes.cx) * Number(attributes.cy) || 0;
    else if (name === 'blip' && attributes.embed) picture.relations.push(attributes.embed);
    // The form that old versions of Word use.
    else if (name === 'shape') picture.area ||= areaOfStyle(attributes.style ?? '');
    else if (name === 'imagedata' && attributes.relation) picture.relations.push(attributes.relation);
  }

  #endPicture(): void {
    const picture = this.#picture;
    this.#picture = undefined;
    if (!picture || picture.isDecoration || this.#moved > 0) return;
    for (const relation of picture.relations) {
      const area = picture.area / picture.relations.length;
      this.pictures.push({
        relation,
        area,
        headings: this.headings,
        // The rows of an open table are not counted yet.
        paragraph: this.#count + (this.#tables[0]?.rows.length || 1),
      });
    }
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
      cell.texts.push(text.trim());
      return;
    }
    this.#addSection({ text: `${text}\n` });
  }

  #addSection(line: TableLine): void {
    this.#count++;
    this.sections.push({
      ...line,
      location: {
        kind: 'section',
        headings: this.headings,
        fromParagraph: this.#count,
        toParagraph: this.#count,
      },
    });
  }
}

const isOn = ({ val }: Record<string, string>) => !/^(0|false|off)$/.test(val ?? '');

const EMU: Record<string, number> = { pt: 12_700, in: 914_400, cm: 360_000, mm: 36_000, px: 9_525 };

/** In square EMU, from a style such as "width:200pt;height:100pt". */
function areaOfStyle(style: string): number {
  const read = (name: string) => {
    const [, value, unit] = new RegExp(`(?:^|;)\\s*${name}:\\s*([\\d.]+)(pt|in|cm|mm|px)`).exec(style) ?? [];
    return Number(value ?? 0) * (EMU[unit ?? ''] ?? 0);
  };
  return read('width') * read('height');
}
