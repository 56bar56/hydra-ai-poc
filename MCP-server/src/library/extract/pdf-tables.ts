// A PDF does not say what a table is, so this works it out from the places of the letters, lines and colours.
// A wrong column is worse than no column: when something is not clear, it is not a table.

/** A letter, in points from the bottom left of the page. */
export interface Letter {
  char: string;
  left: number;
  right: number;
  baseline: number;
  fontSize: number;
  /** Its place in the drawing order. NaN when it is not known. */
  order: number;
}

/** A line that is drawn straight across or straight up. */
export interface Rule {
  isVertical: boolean;
  /** Its x if it is vertical, or else its y. */
  at: number;
  from: number;
  to: number;
  order: number;
}

/** A filled rectangle. */
export interface Fill {
  left: number;
  bottom: number;
  right: number;
  top: number;
  color: number;
  order: number;
}

/** A shape with round corners, such as a button that floats over a web page. */
export type Shape = Omit<Fill, 'color'>;

export interface FoundTable<T extends Letter> {
  /** For each row, how many columns each cell covers. */
  spans: number[][];
  /** The headings above each column, from top to bottom. Empty when they are not known. Columns go from left to right. */
  headings: T[][][];
  rows: T[][][];
}

/** How far apart two lines can be and still be one, such as the borders of two cells. */
const SAME_PLACE = 2.5;
const MAX_RULES = 3000;
const MAX_COLUMNS = 40;
/** The most coloured rectangles that are compared with each other. */
const MAX_BAND_PARTS = 500;
const MAX_BAND = 150;
/** Of one table. More are a drawing. */
const MAX_CELLS = 20_000;
/** A frame around the text of a page is not a table. */
const MAX_CELL_LETTERS = 1500;
/** Of the cells of a table. A drawing with crossing lines has mostly empty ones. */
const MIN_FILLED = 0.5;
/** Between two columns, compared with the size of the letters. A space is about 0.25. */
const COLUMN_GAP = 0.9;
/** How far from a table the names of its rows can be. */
const REACH = 200;
/** Letters closer than this, on both sides of a line, are one text. */
const WORD_GAP = 0.35;
/** Some programs store brackets the wrong way round. */
const NUMBER = /^[()<~]?[-+−–]?[₪$€£]?[-−]?\.?\d[\d.,:/%\-–]*[%₪$€£]?[()]?\**[()]?$|^[-–—.]{1,3}$/;

export interface Drawing {
  rules: Rule[];
  fills: Fill[];
  shapes: Shape[];
}

export function findTables<T extends Letter>(
  letters: T[],
  { rules, fills, shapes }: Drawing,
): FoundTable<T>[] {
  const visible = letters.filter((letter) => letter.char.trim() !== '');
  const tables: FoundTable<T>[] = [];
  let rest = visible;
  const add = (table: FoundTable<T> | undefined) => {
    if (!table) return;
    tables.push(table);
    const used = new Set([...table.headings, ...table.rows].flat(2));
    rest = rest.filter((letter) => !used.has(letter));
  };
  const buttons = shapes.filter(({ left, right, bottom, top }) => right - left < 200 && top - bottom < 80);
  // The lines of an icon on a button are not a part of the table below it.
  const lines = rules.filter(
    ({ isVertical, at, from, to, order }) =>
      !buttons.some(
        (button) =>
          order > button.order &&
          at > (isVertical ? button.left : button.bottom) &&
          at < (isVertical ? button.right : button.top) &&
          from > (isVertical ? button.bottom : button.left) &&
          to < (isVertical ? button.top : button.right),
      ),
  );
  for (const grid of findGrids(lines)) add(readGrid(grid, withoutButtons(rest, grid, buttons), fills));
  const bands = findBands(fills);
  for (const band of bands) add(readBand(band, bands, rest));
  addSpaces(tables, letters);
  return tables;
}

/** Puts the letters of each cell in the order of the file, with the spaces between them. */
function addSpaces<T extends Letter>(tables: FoundTable<T>[], letters: T[]): void {
  const cellOf = new Map<T, T[]>();
  for (const { headings, rows } of tables) {
    for (const cell of [...headings, ...rows].flat()) for (const letter of cell) cellOf.set(letter, cell);
  }
  for (const cell of new Set(cellOf.values())) cell.length = 0;
  let last: T[] | undefined;
  let spaces: T[] = [];
  for (const letter of letters) {
    if (letter.char.trim() === '') {
      spaces.push(letter);
      continue;
    }
    const cell = cellOf.get(letter);
    if (cell && cell === last) for (const space of spaces) cell.push(space);
    cell?.push(letter);
    last = cell;
    spaces = [];
  }
}

// --- Tables with lines

interface Grid {
  /** The places of the lines, from left to right and from top to bottom. */
  xs: number[];
  ys: number[];
  rules: Rule[];
}

function findGrids(all: Rule[]): Grid[] {
  if (all.length > MAX_RULES * 4) return [];
  const rules = joinRules(all);
  const across = rules.filter((rule) => !rule.isVertical);
  const upright = rules.filter((rule) => rule.isVertical);
  if (rules.length > MAX_RULES || across.length < 2 || upright.length < 1) return [];

  // Lines that touch each other belong together.
  const groups = new Map(rules.map((rule) => [rule, [rule]]));
  for (const a of across) {
    for (const b of upright) {
      const touches =
        b.at > a.from - SAME_PLACE &&
        b.at < a.to + SAME_PLACE &&
        a.at > b.from - SAME_PLACE &&
        a.at < b.to + SAME_PLACE;
      if (!touches || groups.get(a) === groups.get(b)) continue;
      const [large, small] = [groups.get(a)!, groups.get(b)!].sort((x, y) => y.length - x.length);
      for (const rule of small!) {
        large!.push(rule);
        groups.set(rule, large!);
      }
    }
  }
  return [...new Set(groups.values())].flatMap((group) => {
    // The ends of the lines are borders too, because many tables have no line on their left and right.
    const placesOf = (isVertical: boolean) =>
      joinPlaces(
        group.flatMap((rule) => (rule.isVertical === isVertical ? [rule.at] : [])),
        group.flatMap((rule) => (rule.isVertical === isVertical ? [] : [rule.from, rule.to])),
      );
    const [xs, ys] = [placesOf(true), placesOf(false).reverse()];
    const isTable =
      xs.length >= 3 && xs.length <= MAX_COLUMNS + 1 && ys.length >= 3 && xs.length * ys.length <= MAX_CELLS;
    return isTable ? [{ xs, ys, rules: group }] : [];
  });
}

/** Joins the pieces of one line. Many programs draw the border of each cell by itself. */
function joinRules(rules: Rule[]): Rule[] {
  const sorted = rules
    .filter(({ from, to }) => to > from)
    .sort((a, b) => Number(a.isVertical) - Number(b.isVertical) || a.at - b.at || a.from - b.from);
  const joined: Rule[] = [];
  for (let start = 0, end; start < sorted.length; start = end) {
    const first = sorted[start]!;
    end = start + 1;
    while (
      end < sorted.length &&
      sorted[end]!.isVertical === first.isVertical &&
      sorted[end]!.at - first.at < SAME_PLACE
    ) {
      end++;
    }
    const pieces = sorted.slice(start, end).sort((a, b) => a.from - b.from);
    let last: Rule | undefined;
    for (const piece of pieces) {
      if (last && piece.from <= last.to + SAME_PLACE) last.to = Math.max(last.to, piece.to);
      else joined.push((last = { ...piece }));
    }
  }
  return joined.filter(({ from, to }) => to - from > SAME_PLACE * 2);
}

/** The places of lines, and the outermost ends of the lines that cross them. */
function joinPlaces(places: number[], ends: number[]): number[] {
  const outer = [
    ends.reduce((least, end) => Math.min(least, end), Infinity),
    ends.reduce((most, end) => Math.max(most, end), -Infinity),
  ];
  const result: number[] = [];
  for (const place of [...places, ...outer].filter(Number.isFinite).sort((a, b) => a - b)) {
    if (result.length === 0 || place - result.at(-1)! > SAME_PLACE * 1.6) result.push(place);
  }
  return result;
}

interface GridCell<T> {
  top: number;
  left: number;
  bottom: number;
  right: number;
  letters: T[];
}

function readGrid<T extends Letter>(
  { xs, ys, rules }: Grid,
  letters: T[],
  fills: Fill[],
): FoundTable<T> | undefined {
  const [columns, rows] = [xs.length - 1, ys.length - 1];
  const inside = letters.filter((letter) => {
    const [x, y] = middleOf(letter);
    return x > xs[0]! && x < xs.at(-1)! && y < ys[0]! && y > ys.at(-1)!;
  });
  if (inside.length === 0) return undefined;

  const cells = joinCells<T>(xs, ys, rules);
  if (!cells) return undefined;
  const cellAt = (row: number, column: number) => cells[row * columns + column]!;
  const indexOf = (places: number[], value: number, isDown: boolean) =>
    places.findIndex((place, index) => index > 0 && (isDown ? value > place : value < place)) - 1;
  for (const letter of inside) {
    const [x, y] = middleOf(letter);
    cellAt(indexOf(ys, y, true), indexOf(xs, x, false)).letters.push(letter);
  }

  const distinct = [...new Set(cells)];
  const filled = distinct.filter((cell) => cell.letters.length > 0);
  if (filled.length < distinct.length * MIN_FILLED) return undefined;
  if (filled.some((cell) => cell.letters.length > MAX_CELL_LETTERS)) return undefined;
  const cellOf = new Map(filled.flatMap((cell) => cell.letters.map((letter) => [letter, cell] as const)));
  if (runsOver(inside, (a, b) => cellOf.get(a) !== cellOf.get(b))) return undefined;
  if (filled.some((cell) => cell.letters.length > 0 && isStack(cell.letters))) return undefined;
  if (hasHiddenRows(distinct)) return undefined;
  const frame = { left: xs[0]!, right: xs.at(-1)!, top: ys[0]!, bottom: ys.at(-1)! };
  if (hasNamesBeside(frame, inside, letters)) return undefined;

  const starts = new Set(filled.filter((cell) => cell.left === cell.right).map((cell) => cell.left));
  const filledRows = new Set(filled.map((cell) => cell.top));
  if (starts.size < 2 || filledRows.size < 2) return undefined;

  const isAlone = (row: number) => {
    for (let column = 0; column < columns; column++) {
      const { left, right } = cellAt(row, column);
      if (left !== right && right - left + 1 < columns) return false;
    }
    return true;
  };
  // A title over the whole width stays in the text above the table.
  const isTitle = (row: number) => columns > 1 && cellAt(row, 0).right === columns - 1;
  let titles = 0;
  while (titles < rows && isTitle(titles)) titles++;
  if (rows - titles < 2) return undefined;

  const colorOf = (row: number) => {
    const x = (xs[columns - 1]! + xs[columns]!) / 2;
    const y = (ys[row]! + ys[row + 1]!) / 2;
    // The smallest one, because the banner of a web page can lie over the first rows.
    let best: Fill | undefined;
    for (const fill of fills) {
      const isHere = x > fill.left && x < fill.right && y > fill.bottom && y < fill.top;
      if (isHere && (!best || areaOf(fill) <= areaOf(best))) best = fill;
    }
    return best?.color;
  };
  // The rows of many tables have two colours in turn, so the heading is compared with two of them. When there is
  // only one, on the last page of a table, a heading is dark.
  const isColored = (row: number) => {
    const color = colorOf(row);
    if (color === colorOf(row + 1)) return false;
    return row + 2 < rows ? color !== colorOf(row + 2) : color !== undefined && isDark(color);
  };
  // Headings over several columns are followed by the headings of each column.
  let joined = 0;
  while (titles + joined < rows && !isAlone(titles + joined)) joined++;
  let headingRows = joined > 0 ? joined + 1 : 1;
  const textsIn = (from: number, to: number) =>
    distinct
      .filter(({ top, letters }) => top >= from && top < to && letters.length > 0)
      .map(({ letters }) => textOf(letters));
  const first = titles + headingRows;
  const below = textsIn(first, rows).filter((text) => NUMBER.test(text)).length;
  const hasColor = joined === 0 ? isColored(titles) : first < rows && colorOf(titles) !== colorOf(first);
  // Without a colour, only words above mostly numbers are clearly headings. One row of them is judged later.
  const isClear = hasColor || (joined > 0 && below > textsIn(first, rows).length / 2);
  const hasValues = textsIn(titles, first).some(isValue);
  if (!isClear || hasValues || headingRows > 4 || first >= rows) headingRows = 0;

  const rowOf = (row: number) =>
    Array.from({ length: columns }, (_, column) => {
      const cell = cellAt(row, column);
      return cell.top === row && cell.left === column ? cell.letters : [];
    });
  const headings = Array.from({ length: headingRows === 0 ? 0 : columns }, (_, column) => {
    const above = Array.from({ length: headingRows }, (_, row) => cellAt(titles + row, column));
    return [...new Set(above)].map((cell) => cell.letters);
  });
  const body = Array.from({ length: rows }, (_, row) => rowOf(row)).slice(titles + headingRows);
  const spans = body.map((_, index) =>
    Array.from({ length: columns }, (_, column) => {
      const { left, right } = cellAt(titles + headingRows + index, column);
      return left === column ? right - left + 1 : 1;
    }),
  );
  return { headings, rows: body, spans };
}

/** The letters that are not on a button. Unlike the colour of a cell, a button lies over the lines of the table. */
function withoutButtons<T extends Letter>(letters: T[], { xs, ys }: Grid, shapes: Shape[]): T[] {
  const isBetween = (place: number, from: number, to: number) =>
    place > from + SAME_PLACE && place < to - SAME_PLACE;
  const buttons = shapes.filter(
    ({ left, right, bottom, top }) =>
      right > xs[0]! &&
      left < xs.at(-1)! &&
      top > ys.at(-1)! &&
      bottom < ys[0]! &&
      (xs.some((x) => isBetween(x, left, right)) || ys.some((y) => isBetween(y, bottom, top))),
  );
  if (buttons.length === 0) return letters;
  return letters.filter((letter) => {
    const [x, y] = middleOf(letter);
    return !buttons.some(
      ({ left, right, bottom, top, order }) =>
        letter.order > order && x > left && x < right && y > bottom && y < top,
    );
  });
}

/** The cells of a grid, row by row. Places without a line between them are one cell. */
function joinCells<T>(xs: number[], ys: number[], rules: Rule[]): GridCell<T>[] | undefined {
  const [columns, rows] = [xs.length - 1, ys.length - 1];
  const near = (places: number[], isVertical: boolean) =>
    places.map((place) =>
      rules.filter((rule) => rule.isVertical === isVertical && Math.abs(rule.at - place) <= SAME_PLACE * 2),
    );
  const [upright, across] = [near(xs, true), near(ys, false)];
  const isDrawn = (lines: Rule[], from: number, to: number) => {
    let covered = 0;
    for (const line of lines) covered += Math.max(0, Math.min(to, line.to) - Math.max(from, line.from));
    return covered > (to - from) * 0.6;
  };
  const parents = Array.from({ length: rows * columns }, (_, index) => index);
  const rootOf = (index: number) => {
    let root = index;
    while (parents[root] !== root) root = parents[root] = parents[parents[root]!]!;
    return root;
  };
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      if (column + 1 < columns && !isDrawn(upright[column + 1]!, ys[row + 1]!, ys[row]!))
        parents[rootOf(index + 1)] = rootOf(index);
      if (row + 1 < rows && !isDrawn(across[row + 1]!, xs[column]!, xs[column + 1]!))
        parents[rootOf(index + columns)] = rootOf(index);
    }
  }
  const found = new Map<number, GridCell<T> & { size: number }>();
  const cells = parents.map((_, index) => {
    const [row, column, root] = [Math.floor(index / columns), index % columns, rootOf(index)];
    let cell = found.get(root);
    if (!cell) {
      cell = { top: row, bottom: row, left: column, right: column, letters: [], size: 0 };
      found.set(root, cell);
    }
    cell.bottom = Math.max(cell.bottom, row);
    cell.left = Math.min(cell.left, column);
    cell.right = Math.max(cell.right, column);
    cell.size++;
    return cell;
  });
  // Each cell must be a rectangle, or else the lines are something else.
  const areRectangles = [...found.values()].every(
    ({ top, bottom, left, right, size }) => size === (bottom - top + 1) * (right - left + 1),
  );
  return areRectangles ? cells : undefined;
}

/** Whether text goes on over the lines between the cells, which are then not the borders of cells. */
function runsOver<T extends Letter>(letters: T[], isApart: (a: T, b: T) => boolean): boolean {
  let [rows, crossed] = [0, 0];
  for (const { pieces } of toRows(letters, WORD_GAP)) {
    rows++;
    const crossings = pieces.flatMap(({ letters }) =>
      letters.flatMap((letter, i) =>
        i > 0 && isApart(letters[i - 1]!, letter)
          ? [(letter.left - letters[i - 1]!.right) / letter.fontSize]
          : [],
      ),
    );
    if (crossings.some((gap) => gap < 0.1)) return true; // in the middle of a word
    if (crossings.length > 0) crossed++;
  }
  return crossed > rows / 4;
}

/** Whether a cell has a number on each of its lines. Then a line between two rows is missing. */
function isStack(letters: Letter[]): boolean {
  const lines = toRows(letters);
  return (
    lines.length > 1 &&
    lines.every(({ pieces }) => NUMBER.test(textOf(pieces.flatMap(({ letters }) => letters))))
  );
}

/** Whether all cells of a row have the same lines, and at least 3. They are probably rows without lines between them. */
function hasHiddenRows<T extends Letter>(cells: GridCell<T>[]): boolean {
  const rows = new Map<number, number[][]>();
  for (const { top, letters } of cells) {
    if (letters.length === 0) continue;
    const lines = toRows(letters).map(({ baseline }) => baseline);
    rows.set(top, [...(rows.get(top) ?? []), lines]);
  }
  return [...rows.values()].some(
    ([first, ...others]) =>
      first!.length >= 3 &&
      others.length > 0 &&
      others.every(
        (lines) => lines.length === first!.length && lines.every((y, i) => Math.abs(y - first![i]!) < 1),
      ),
  );
}

/** Whether there is text beside most rows of a table, such as their names. They would be lost without it. */
function hasNamesBeside<T extends Letter>(
  { left, right, top, bottom }: Omit<Shape, 'order'>,
  inside: T[],
  letters: T[],
): boolean {
  const own = new Set(inside);
  const beside = letters.filter((letter) => {
    const [x, y] = middleOf(letter);
    return !own.has(letter) && y < top && y > bottom && (x < left ? left - x : x - right) < REACH;
  });
  if (beside.length === 0) return false;
  const rows = toRows(inside);
  const lines = [
    beside.filter((letter) => middleOf(letter)[0] < left),
    beside.filter((letter) => middleOf(letter)[0] >= left),
  ];
  return lines.some((side) => {
    const places = toRows(side).map(({ baseline }) => baseline);
    const fits = (place: number) =>
      rows.some(({ baseline, fontSize }) => Math.abs(baseline - place) < fontSize * 0.3);
    const fitting = places.filter(fits).length;
    return fitting >= 2 && fitting > places.length * 0.6 && fitting > rows.length * 0.4;
  });
}

function middleOf({ left, right, baseline, fontSize }: Letter): [x: number, y: number] {
  return [(left + right) / 2, baseline + fontSize * 0.3];
}

// --- Tables without lines, below a coloured band with the headings

/** Letters next to each other. */
interface Piece<T> {
  left: number;
  right: number;
  letters: T[];
}

interface PieceRow<T> {
  baseline: number;
  fontSize: number;
  pieces: Piece<T>[];
}

/** Coloured rectangles that can hold headings. Those of one colour that touch each other are one band. */
function findBands(fills: Fill[]): Fill[] {
  const colored = fills.filter(({ bottom, top, color }) => top - bottom < MAX_BAND && isColor(color));
  if (colored.length > MAX_BAND_PARTS) return [];
  let bands = colored.map((fill) => ({ ...fill, area: areaOf(fill) }));
  for (let found = true; found;) {
    found = false;
    const joined: typeof bands = [];
    for (const band of bands) {
      const other = joined.find(
        (other) =>
          other.color === band.color &&
          overlap(other, band) > -SAME_PLACE &&
          Math.min(other.top, band.top) - Math.max(other.bottom, band.bottom) > -SAME_PLACE,
      );
      if (!other) {
        joined.push(band);
        continue;
      }
      other.left = Math.min(other.left, band.left);
      other.right = Math.max(other.right, band.right);
      other.bottom = Math.min(other.bottom, band.bottom);
      other.top = Math.max(other.top, band.top);
      other.area += band.area;
      other.order = Math.min(other.order, band.order);
      found = true;
    }
    bands = joined;
  }
  return bands
    .filter((band) => {
      const height = band.top - band.bottom;
      // Shapes that only touch, such as the bars of a chart, do not fill their rectangle.
      return (
        height > 8 && height < MAX_BAND && band.right - band.left > 80 && band.area > areaOf(band) * 0.85
      );
    })
    .sort((x, y) => y.top - x.top);
}

const areaOf = ({ left, right, bottom, top }: Shape) => (right - left) * (top - bottom);

const partsOf = (color: number) => [color >> 16, (color >> 8) & 255, color & 255];
const isColor = (color: number) => partsOf(color).some((part) => part < 240);
const isDark = (color: number) => partsOf(color).reduce((sum, part) => sum + part, 0) < 3 * 128;

function readBand<T extends Letter>(band: Fill, bands: Fill[], letters: T[]): FoundTable<T> | undefined {
  const near = letters.filter((letter) => {
    const [x, y] = middleOf(letter);
    return x > band.left - SAME_PLACE && x < band.right + SAME_PLACE && y < band.top;
  });
  const isHeading = (letter: T) => middleOf(letter)[1] > band.bottom;
  // The banner of a web page can lie over the text of a chart. Headings are drawn on their band.
  if (near.some((letter) => isHeading(letter) && letter.order < band.order)) return undefined;
  const headings = toRows(near.filter(isHeading));
  // A band of the same colour is the start of another table, or every second row of this one has that colour.
  const next = bands.find(
    (other) =>
      other.top < band.bottom + SAME_PLACE &&
      other !== band &&
      other.color === band.color &&
      overlap(other, band) > 0,
  );
  const below = toRows(
    near.filter((letter) => !isHeading(letter) && (!next || middleOf(letter)[1] > next.top)),
  );
  if (headings.length === 0 || !headings.some(({ pieces }) => pieces.length > 1)) return undefined;

  const columns = findColumns(below, band);
  if (!columns) return undefined;
  const rows = readRows(below, columns, band);
  if (!rows || rows.length < 3) return undefined;
  // Of the columns, at least one has numbers, and usually all but the first.
  const share = (column: number, test: (text: string) => boolean) => {
    const texts = rows.map((row) => textOf(row[column]!)).filter((text) => text !== '');
    return texts.length < rows.length * 0.4 ? 0 : texts.filter(test).length / texts.length;
  };
  const withNumbers = columns.filter((_, column) => share(column, (text) => NUMBER.test(text)) > 0.8).length;
  if (withNumbers < Math.max(1, columns.length / 2 - 0.5)) return undefined;

  const found = readHeadings(headings, columns);
  if (!found || found.some((heading) => heading.some((letters) => isValue(textOf(letters)))))
    return undefined;
  const used = rows.flat(2);
  const lowest = used.reduce((least, letter) => Math.min(least, letter.baseline), Infinity);
  if (hasNamesBeside({ ...band, bottom: lowest }, used, letters)) return undefined;
  return { headings: found, rows, spans: rows.map((row) => row.map(() => 1)) };
}

/** Rows of letters, from top to bottom. A wide gap separates two pieces. */
function toRows<T extends Letter>(letters: T[], gap = COLUMN_GAP): PieceRow<T>[] {
  const rows: { baseline: number; fontSize: number; letters: T[] }[] = [];
  for (const letter of [...letters].sort((a, b) => b.baseline - a.baseline)) {
    const row = rows.at(-1);
    const size = Math.max(row?.fontSize ?? 0, letter.fontSize);
    // A small raised number, as in R², is further from the line that it belongs to.
    const isRaised = row !== undefined && row.fontSize < letter.fontSize * 0.8;
    if (row && row.baseline - letter.baseline < size * (isRaised ? 0.5 : 0.3)) {
      row.letters.push(letter);
      row.fontSize = size;
      if (isRaised) row.baseline = letter.baseline;
    } else rows.push({ baseline: letter.baseline, fontSize: letter.fontSize, letters: [letter] });
  }
  return rows.map(({ baseline, fontSize, letters }) => {
    const pieces: Piece<T>[] = [];
    for (const letter of letters.sort((a, b) => a.left - b.left)) {
      const piece = pieces.at(-1);
      if (piece && letter.left - piece.right < fontSize * gap) {
        piece.letters.push(letter);
        piece.right = Math.max(piece.right, letter.right);
      } else pieces.push({ left: letter.left, right: letter.right, letters: [letter] });
    }
    return { baseline, fontSize, pieces };
  });
}

type Column = Pick<Fill, 'left' | 'right'>;
const overlap = (a: Column, b: Column) => Math.min(a.right, b.right) - Math.max(a.left, b.left);

/** The columns that the first rows agree on. */
function findColumns<T extends Letter>(rows: PieceRow<T>[], band: Fill): Column[] | undefined {
  if (rows.length < 3 || band.bottom - rows[0]!.baseline > rows[0]!.fontSize * 4) return undefined;
  const first = rows.slice(0, 12);
  const count = first.reduce((most, { pieces }) => Math.max(most, pieces.length), 0);
  const full = first.filter(({ pieces }) => pieces.length === count);
  if (count < 2 || count > MAX_COLUMNS || full.length < 2) return undefined;
  const columns = Array.from({ length: count }, (_, index) => ({
    left: Math.min(...full.map(({ pieces }) => pieces[index]!.left)),
    right: Math.max(...full.map(({ pieces }) => pieces[index]!.right)),
  }));
  const isApart = columns.every((column, index) => index === 0 || column.left > columns[index - 1]!.right);
  return isApart ? columns : undefined;
}

/** The rows below the band, up to the first one that does not fit the columns. Undefined when they are not clear. */
function readRows<T extends Letter>(
  below: PieceRow<T>[],
  columns: Column[],
  band: Fill,
): T[][][] | undefined {
  const rows: { cells: T[][]; baseline: number; fontSize: number }[] = [];
  // The usual distance between rows, and not between the two lines of a long name.
  const usual = middle(
    below
      .slice(1)
      .flatMap(({ baseline, pieces }, i) => (pieces.length > 1 ? [below[i]!.baseline - baseline] : [])),
  );
  let previous = band.bottom;
  for (const { baseline, fontSize, pieces } of below) {
    const distance = previous - baseline;
    if (rows.length > 0 && distance > Math.max(usual * 2.2, fontSize * 3.5)) break;

    const cells = columns.map((): T[] => []);
    const fits = pieces.every((piece) => {
      const at = columns.flatMap((column, index) => (overlap(column, piece) > 0 ? [index] : []));
      if (at.length !== 1) return false;
      cells[at[0]!]!.push(...piece.letters);
      return true;
    });
    if (!fits) break;
    for (const piece of pieces) {
      const column = columns.find((column) => overlap(column, piece) > 0)!;
      column.left = Math.min(column.left, piece.left);
      column.right = Math.max(column.right, piece.right);
    }
    previous = baseline;

    // The name of this row can be the line above it, when the numbers are in the middle of a name of two lines.
    const above = rows.at(-1)?.cells.findIndex((cell) => cell.length > 0) ?? -1;
    const isAlone = rows.at(-1)?.cells.filter((cell) => cell.length > 0).length === 1;
    if (isAlone && cells[above]!.length === 0 && distance < usual * 0.8) return undefined;

    // The second line of a long name is closer to the first one than the next row is.
    const last = rows.at(-1);
    if (last && pieces.length === 1 && distance < usual * 0.8) {
      const only = cells.findIndex((cell) => cell.length > 0);
      // It can also belong to the row below it.
      if (last.cells[only]!.length === 0 || NUMBER.test(textOf(cells[only]!))) return undefined;
      last.cells[only]!.push(...cells[only]!);
    } else rows.push({ cells, baseline, fontSize });
  }
  return rows.map(({ cells }) => cells);
}

function middle(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}

/** The headings of each column, or undefined when it is not clear where one of them belongs. */
function readHeadings<T extends Letter>(rows: PieceRow<T>[], columns: Column[]): T[][][] | undefined {
  const headings = columns.map((): T[][] => []);
  const started = new Set<number>();
  for (const { pieces } of rows) {
    const taken = new Set<number>();
    for (const piece of pieces) {
      const over = findOver(columns, piece);
      if (!over || over.some((column) => taken.has(column))) return undefined;
      for (const column of over) {
        taken.add(column);
        headings[column]!.push(piece.letters);
      }
    }
    // A heading above only one of the columns that start below it can be for all of them.
    const isUnclear = [...taken].some(
      (column) =>
        started.has(column) && [column - 1, column + 1].some((next) => taken.has(next) && !started.has(next)),
    );
    if (isUnclear) return undefined;
    for (const column of taken) started.add(column);
  }
  // The names of the rows often have no heading.
  return headings.filter((heading) => heading.length === 0).length < 2 ? headings : undefined;
}

/** The columns that a heading is above. Undefined when it is only partly above one, or between two. */
function findOver(columns: Column[], piece: Column): number[] | undefined {
  const width = ({ left, right }: Column) => right - left;
  const shares = columns.map((column) => overlap(column, piece) / Math.min(width(column), width(piece)));
  if (shares.some((share) => share > 0 && share < 0.4)) return undefined;
  const over = shares.flatMap((share, index) => (share > 0 ? [index] : []));
  if (over.length > 0) return over;
  // Beside its column, as a short name above numbers that are on the other side.
  const distances = columns.map((column) => -overlap(column, piece));
  const [first, second] = [...distances].sort((a, b) => a - b);
  return first! * 3 < (second ?? Infinity) ? [distances.indexOf(first!)] : undefined;
}

/** Only to see what kind of text it is. The order of Hebrew letters is not right. */
function textOf(letters: Letter[]): string {
  return letters.map(({ char }) => char).join('');
}

/** A number that is not a year. Years are often headings. */
function isValue(text: string): boolean {
  return /\d/.test(text) && NUMBER.test(text) && !/^[()]?(?:19|20)\d\d[()]?$/.test(text);
}
