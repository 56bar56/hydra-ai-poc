import type { Section } from './types.ts';

// A table is part of the text, in the form that Markdown uses:
//
//   | Plan  | Price |
//   |---|---|
//   | Basic | ₪99   |
//
// The line of dashes says "this is a table". A | on its own does not, because many texts have one.
// A table whose header is not known has a header with empty cells.

/** Follows the first row. Without it, the rows are not a table. */
export const DASHES = '\n|---|';
/** Longest header that is repeated in each part of a table. */
const MAX_HEADER = 500;
/** Such as 12, -0.67***, ₪1,200, 45%, (3.1) or 2026-01-31. */
const IS_NUMBER = /^[-+−–(<>=≤≥ ]*[₪$€£]? ?[-−]?\.?\d[\d.,:/\-– ]*[%₪$€£]?[)* ]*$/;
const LONGEST_NUMBER = 40;
const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}]/u;

/** One row of a table, or a line of text next to it. */
export interface TableLine extends Pick<Section, 'text'> {
  /** Set for each row. A part of the table that starts here needs `header` before it, unless it is in the text. */
  row?: { header: string; hasHeader: boolean };
}

export interface Table {
  rows: string[][];
  /** How many rows at the top are a header, as the file says. */
  headerRows: number;
  /** Whether the file says that the first column is on the right. */
  isRightToLeft: boolean;
}

export function formatRow(cells: string[]): string {
  return `| ${cells.map((cell) => cell.replace(/\s+/g, ' ').trim().replaceAll('|', '\\|')).join(' | ')} |`;
}

/** The first row of a table and the line of dashes. A very wide header is repeated only in part. */
export function formatHeader(cells: string[]): { full: string; repeated: string } {
  let width = 1;
  let length = 0;
  for (const [index, cell] of cells.entries()) {
    length += formatRow([cell]).length + '---|'.length;
    if (length > MAX_HEADER) break;
    width = index + 1;
  }
  const dashes = `|${'---|'.repeat(width)}`;
  const start = formatRow(cells.slice(0, width));
  // One very long cell can be a whole text.
  const repeated = start.length > MAX_HEADER ? formatRow(['']) : start;
  return { full: `${formatRow(cells)}\n${dashes}\n`, repeated: `${repeated}\n${dashes}\n` };
}

/** Writes a table as text. Tables that only place text on the page become lines of text. */
export function writeTable({ rows, headerRows, isRightToLeft }: Table): TableLine[] {
  const clean = rows.map((row) => row.map((cell) => cell.replace(/\s+/g, ' ').trim()));
  const isFilled = (row: string[]) => row.some((cell) => /[^\s|]/.test(cell));
  const filled = clean.filter(isFilled);
  const filledHeaderRows = clean.slice(0, headerRows).filter(isFilled).length;
  const width = filled.reduce((most, row) => Math.max(most, row.length), 0);
  const columns = Array.from({ length: width }, (_, column) => column).filter((column) =>
    filled.some((row) => row[column]),
  );
  const firstRow = filled.findIndex((row, index) => !isTitle(row, filled[index + 1]));
  const start = firstRow === -1 ? filled.length : firstRow;
  const lines: TableLine[] = filled
    .slice(0, start)
    .map((row) => ({ text: `${row.filter((cell) => cell !== '').join(' ')}\n` }));
  let cells = filled.slice(start).map((row) => columns.map((column) => row[column] ?? ''));
  if (cells.length === 0) return lines;
  if (!isRightToLeft && isStoredBackwards(cells)) cells = cells.map((row) => row.reverse());

  const known = filledHeaderRows > start || looksLikeHeader(cells);
  const { full, repeated: header } = formatHeader(known ? cells.shift()! : columns.map(() => ''));
  if (known) lines.push({ text: full, row: { header, hasHeader: true } });
  for (const [index, row] of cells.entries()) {
    const hasHeader = index === 0 && !known;
    lines.push({ text: `${hasHeader ? header : ''}${formatRow(row)}\n`, row: { header, hasHeader } });
  }
  // An empty line ends the table, so that the next table does not become a part of it.
  lines.at(-1)!.text += '\n';
  return lines;
}

/** Whether a row above the table is a title: it has one text. Only "|  | Price |" above "| Basic | 9 |" is a header. */
export function isTitle(row: string[], next: string[] = []): boolean {
  const count = (cells: string[]) => cells.filter((cell) => cell !== '').length;
  return count(row) < 2 && (Boolean(row[0]) || !next[0] || count(next) !== 2);
}

const isNumber = (cell: string) => cell.length <= LONGEST_NUMBER && IS_NUMBER.test(cell);

/** Whether a name is above a column of numbers. With two columns it can also be a form, such as "Name | Dana". */
function looksLikeHeader([first, ...rest]: string[][]): boolean {
  if (first!.length < 3) return false;
  return first!.some((name, column) => {
    const below = rest.map((row) => row[column]!).filter((cell) => cell !== '');
    return name !== '' && !isNumber(name) && below.length >= 3 && below.every((cell) => isNumber(cell));
  });
}

/**
 * Some Hebrew tables are made as English ones: their first column is on the left, and it is the last one that
 * people read. The names of the rows, or the only Hebrew header, are then in the last column, and numbers are in the first.
 */
function isStoredBackwards(rows: string[][]): boolean {
  const isHebrew = (cell: string) => RIGHT_TO_LEFT.test(cell);
  const areMost = (cells: string[], test: (cell: string) => boolean) =>
    cells.filter(test).length > cells.length / 2;
  // Of each row the first and the last cell with text, because of cells that were joined.
  const first = rows.map((row) => row.find((cell) => cell !== '')!);
  const last = rows.map((row) => row.findLast((cell) => cell !== '')!);
  if (!areMost(first.slice(1), isNumber)) return false;
  return areMost(last.slice(1), isHebrew) || (isHebrew(last[0]!) && !rows.some((row) => isHebrew(row[0]!)));
}

/** Whether a position is after a backslash that keeps a | in its cell. */
export function isEscaped(text: string, index: number): boolean {
  return text[index] === '|' && text[index - 1] === '\\';
}

function isSeparator(line: string, minDashes = 1): boolean {
  if (!line.includes('|') || /[^\s|:-]/.test(line)) return false;
  return splitRow(line).every((cell) => /^:?-+:?$/.test(cell) && cell.length >= minDashes);
}

function splitRow(line: string): string[] {
  const cells = line.trim().split(/(?<!\\)\|/);
  if (cells[0]!.trim() === '') cells.shift();
  if (cells.length > 1 && cells.at(-1)!.trim() === '') cells.pop();
  return cells.map((cell) => cell.trim().replaceAll('\\|', '|'));
}

/** The text without the signs of its tables, for finding it by words and by meaning. */
export function flattenTables(text: string): string {
  if (!text.includes('|')) return text;
  const lines = text.split('\n');
  const result: string[] = [];
  let inTable = false;
  for (const [index, line] of lines.entries()) {
    const startsTable = !inTable && line.includes('|') && isSeparator(lines[index + 1] ?? '');
    if (startsTable) inTable = true;
    else if (inTable && !line.includes('|')) inTable = false;
    if (!inTable) result.push(line);
    // A row with - in each cell is a row. A header that was cut can have a second line of dashes.
    else if (startsTable || !isSeparator(line, 3)) {
      const cells = splitRow(line);
      if (cells.some((cell) => cell !== '')) result.push(cells.join(' | '));
    }
  }
  return result.join('\n');
}
