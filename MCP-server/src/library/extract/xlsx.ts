import type { ExtractedSection } from '../chunker.ts';
import type { Location, Warning } from '../types.ts';
import type { ExtractTools, PendingBlock } from './context.ts';
import type { Extraction } from './index.ts';
import { formatHeader, formatRow, isTitle } from '../tables.ts';
import { OfficePackage, type Relation } from './office.ts';

const MAX_EMPTY_CELLS = 50;
const DAY_MS = 86_400_000;
type DateKind = 'date' | 'time' | 'datetime';

interface SheetRow {
  row: number;
  section: ExtractedSection;
}

interface SheetResult {
  missing: number;
  rows: SheetRow[];
  drawingParts: string[];
}

export async function extractXlsx(path: string, tools: ExtractTools): Promise<Extraction> {
  const office = await OfficePackage.open(path);
  try {
    const main = await office.mainPart('xl/workbook.xml');
    const relations = await office.relations(main);
    const partOf = (type: string) => [...relations.values()].find((part) => part.type === type)?.target;

    const sheets: { name: string; part: string }[] = [];
    let uses1904 = false;
    await office.read(main, {
      open(name, attributes) {
        if (name === 'workbookPr') uses1904 = /^(1|true)$/.test(attributes.date1904 ?? '');
        if (name !== 'sheet') return;
        const relation = relations.get(attributes.relation ?? '');
        if (relation?.type === 'worksheet')
          sheets.push({ name: attributes.name ?? '', part: relation.target });
      },
    });
    const strings = await readSharedStrings(office, partOf('sharedStrings'));
    const dateStyles = await readDateStyles(office, partOf('styles'));

    const pending: PendingBlock[] = [];
    let missing = 0;
    for (const sheet of sheets) {
      const result = await readSheet(
        office,
        sheet,
        await office.relations(sheet.part),
        (style, type, value) => {
          if (type === 's') return strings[Number(value)] ?? '';
          if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE';
          const kind = type === '' || type === 'n' ? dateStyles[style] : undefined;
          return kind ? formatDate(Number(value), kind, uses1904) : value;
        },
      );
      missing += result.missing;
      const header = result.rows.length > 0 ? result.rows[0]!.section.text.replace(/\n$/, '') : undefined;
      const entries: { row: number; kind: 0 | 1; order: number; block: PendingBlock }[] = [];
      let order = 0;
      for (const row of result.rows) {
        entries.push({
          row: row.row,
          kind: 0,
          order: order++,
          block: { kind: 'section', section: row.section },
        });
      }
      for (const drawingPart of result.drawingParts) {
        for (const image of await readDrawingImageRows(office, drawingPart)) {
          const target = image.target;
          const location: Location = {
            kind: 'sheet',
            sheet: sheet.name,
            fromRow: image.row,
            toRow: image.row,
          };
          entries.push({
            row: image.row,
            kind: 1,
            order: order++,
            block: {
              kind: 'image',
              pending: {
                location,
                ...(header !== undefined ? { context: header } : {}),
                load: async () => {
                  const size = office.entrySize(target);
                  if (size === undefined) return null;
                  if (size > tools.context.maxImageBytes) {
                    tools.noteTooLarge();
                    return null;
                  }
                  return { data: await office.readBytes(target) };
                },
              },
            },
          });
        }
      }
      entries.sort((a, b) => a.row - b.row || a.kind - b.kind || a.order - b.order);
      for (const entry of entries) pending.push(entry.block);
    }
    const warnings: Warning[] =
      missing > 0
        ? [
            {
              code: 'FORMULAS_LEFT_OUT',
              message: `${missing} formula(s) have no saved value and were left out. Open the file in Excel and save it to fix this.`,
              count: missing,
              locations: [],
            },
          ]
        : [];
    const extraction = await tools.materialize(pending);
    extraction.warnings.unshift(...warnings);
    return extraction;
  } finally {
    office.close();
  }
}

async function readDrawingImageRows(
  office: OfficePackage,
  part: string,
): Promise<{ row: number; target: string }[]> {
  if (!office.has(part)) return [];
  const relations = await office.relations(part);
  const images: { row: number; target: string }[] = [];
  let inFrom = false;
  let readingRow = false;
  let row = 1;
  let rowText = '';
  let pendingRelation: string | undefined;

  await office.read(part, {
    open(name, attributes) {
      if (name === 'twoCellAnchor' || name === 'oneCellAnchor' || name === 'absoluteAnchor') {
        row = 1;
        inFrom = false;
        readingRow = false;
        pendingRelation = undefined;
      } else if (name === 'from') {
        inFrom = true;
      } else if (name === 'row' && inFrom) {
        readingRow = true;
        rowText = '';
      } else if (name === 'blip' && attributes.embed) {
        pendingRelation = attributes.embed;
      } else if (name === 'imagedata' && attributes.relation) {
        pendingRelation = attributes.relation;
      }
    },
    text(text) {
      if (readingRow) rowText += text;
    },
    close(name) {
      if (name === 'row' && readingRow) {
        readingRow = false;
        const parsed = Number.parseInt(rowText, 10);
        row = Number.isFinite(parsed) ? parsed + 1 : 1;
      } else if (name === 'from') {
        inFrom = false;
      } else if (
        (name === 'twoCellAnchor' || name === 'oneCellAnchor' || name === 'absoluteAnchor') &&
        pendingRelation
      ) {
        const target = relations.get(pendingRelation)?.target;
        if (target) images.push({ row, target });
        pendingRelation = undefined;
      }
    },
  });
  return images;
}

/** Reads one sheet, returning its text rows and any drawing parts it references. */
async function readSheet(
  office: OfficePackage,
  sheet: { name: string; part: string },
  relations: Map<string, Relation>,
  format: (style: number, type: string, value: string) => string,
): Promise<SheetResult> {
  let rowNumber = 0;
  let cells: string[] = [];
  let column = 0;
  let cell = { style: 0, type: '', value: '', hasFormula: false };
  let reading = false;
  let phonetic = false;
  let header: string | undefined;
  let missing = 0;
  const rows: SheetRow[] = [];
  const drawingParts: string[] = [];
  type Row = { cells: string[]; location: ExtractedSection['location']; row: number };
  /** The last row above the table. The next row shows whether it is a title or the header. */
  let waiting: Row | undefined;
  const addTop = ({ cells, location, row }: Row, next?: string[]) => {
    if (isTitle(cells, next)) {
      rows.push({ row, section: { text: `${cells.at(-1)}\n`, location } });
      return;
    }
    const { full, repeated } = formatHeader(cells);
    rows.push({ row, section: { text: full, location, row: { header: repeated, hasHeader: true } } });
    header = repeated;
  };
  await office.read(sheet.part, {
    open(name, attributes) {
      if (name === 'drawing') {
        const relation = relations.get(attributes.relation ?? '');
        if (relation?.type === 'drawing') drawingParts.push(relation.target);
      } else if (name === 'row') {
        rowNumber = attributes.r ? Number(attributes.r) : rowNumber + 1;
        cells = [];
        column = 0;
      } else if (name === 'c') {
        const target = attributes.r ? columnIndex(attributes.r) : column;
        // Keep columns lined up, except across very wide empty areas.
        for (let gap = Math.min(target - column, MAX_EMPTY_CELLS); gap > 0; gap--) cells.push('');
        column = target + 1;
        cell = { style: Number(attributes.s ?? 0), type: attributes.t ?? '', value: '', hasFormula: false };
      } else if (name === 'f') cell.hasFormula = true;
      else if (name === 'rPh') phonetic = true;
      else if (name === 'v' || name === 't') reading = !phonetic;
    },
    text(text) {
      if (reading) cell.value += text;
    },
    close(name) {
      if (name === 'v' || name === 't') reading = false;
      else if (name === 'rPh') phonetic = false;
      else if (name === 'c') {
        if (cell.hasFormula && cell.value === '' && cell.type !== 'str') missing++;
        const value = cell.value === '' ? '' : format(cell.style, cell.type, cell.value);
        cells.push(value.replace(/\s*\n\s*/g, ' ').trim());
      } else if (name === 'row') {
        while (cells.at(-1) === '') cells.pop();
        if (cells.length === 0) return;
        const location = { kind: 'sheet' as const, sheet: sheet.name, fromRow: rowNumber, toRow: rowNumber };
        if (header === undefined) {
          if (waiting) addTop(waiting, cells);
          waiting = { cells, location, row: rowNumber };
        }
        if (header !== undefined) {
          waiting = undefined;
          rows.push({
            row: rowNumber,
            section: { text: `${formatRow(cells)}\n`, location, row: { header, hasHeader: false } },
          });
        }
      }
    },
  });
  if (waiting) addTop(waiting);
  return { missing, rows, drawingParts };
}

async function readSharedStrings(office: OfficePackage, part: string | undefined): Promise<string[]> {
  const strings: string[] = [];
  if (!part || !office.has(part)) return strings;
  let current = '';
  let reading = false;
  let phonetic = false;
  await office.read(part, {
    open(name) {
      if (name === 'si') current = '';
      else if (name === 'rPh') phonetic = true;
      else if (name === 't') reading = !phonetic;
    },
    text(text) {
      if (reading) current += text;
    },
    close(name) {
      if (name === 't') reading = false;
      else if (name === 'rPh') phonetic = false;
      else if (name === 'si') strings.push(current);
    },
  });
  return strings;
}

/** Excel stores dates as numbers. Only the cell style says that a number is a date. */
async function readDateStyles(
  office: OfficePackage,
  part: string | undefined,
): Promise<(DateKind | undefined)[]> {
  const styles: (DateKind | undefined)[] = [];
  if (!part || !office.has(part)) return styles;
  const formats = new Map<number, string>();
  let inCellFormats = false;
  await office.read(part, {
    open(name, attributes) {
      if (name === 'numFmt') formats.set(Number(attributes.numFmtId), attributes.formatCode ?? '');
      else if (name === 'cellXfs') inCellFormats = true;
      else if (name === 'xf' && inCellFormats) {
        const id = Number(attributes.numFmtId ?? 0);
        styles.push(dateKind(id, formats.get(id)));
      }
    },
    close(name) {
      if (name === 'cellXfs') inCellFormats = false;
    },
  });
  return styles;
}

function dateKind(id: number, code: string | undefined): DateKind | undefined {
  if (code === undefined) {
    if ((id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return 'date';
    if ((id >= 18 && id <= 21) || (id >= 45 && id <= 47)) return 'time';
    return id === 22 ? 'datetime' : undefined;
  }
  // Drop quoted text, escaped letters and colour or locale tags, which may contain the same letters.
  const plain = code
    .replace(/"[^"]*"|\\.|_.|\*./g, '')
    .replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, '')
    .split(';')[0]!;
  const hasTime = /[hs]/i.test(plain);
  const hasDate = /[dy]/i.test(plain) || (/m/i.test(plain) && !hasTime);
  if (hasDate) return hasTime ? 'datetime' : 'date';
  return hasTime ? 'time' : undefined;
}

function formatDate(serial: number, kind: DateKind, uses1904: boolean): string {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_466) return String(serial);
  const seconds = Math.round(serial * 86_400);
  if (kind === 'time') {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  }
  // Excel counts a 29 February 1900 that never existed.
  const epoch = uses1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, serial < 60 ? 31 : 30);
  const iso = new Date(epoch + Math.round((seconds / 86_400) * DAY_MS)).toISOString();
  return kind === 'date' ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ');
}

function columnIndex(reference: string): number {
  let index = 0;
  for (const letter of reference.replace(/[^A-Z]/gi, '').toUpperCase())
    index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}
