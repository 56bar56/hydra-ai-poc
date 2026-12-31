import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractFile, sectionsOf } from '../src/library/extract/index.ts';
import { makePdf } from './helpers/pdf.ts';

let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pdf-tables-'));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

async function read(...commands: string[]): Promise<string> {
  const path = join(folder, 'page.pdf');
  await writeFile(path, makePdf([{ draw: commands.join('\n') }]));
  const extraction = await extractFile(path, 'pdf', new AbortController().signal);
  return sectionsOf(extraction)
    .map(({ text }) => text)
    .join('');
}

/** Brackets have a meaning in a PDF. */
const text = (x: number, y: number, words: string, size = 10) =>
  `BT /F1 ${size} Tf ${x} ${y} Td (${words.replace(/[()]/g, '\\$&')}) Tj ET`;
const line = (x1: number, y1: number, x2: number, y2: number) => `${x1} ${y1} m ${x2} ${y2} l S`;
const box = (x: number, y: number, width: number, height: number, color: string) =>
  `${color} rg ${x} ${y} ${width} ${height} re f 0 g`;
const BLUE = '0.1 0.3 0.6';

/** Columns at 100, 200, 300 and 400, and rows of 20 points from 700 down. */
const grid = (rows: number, columns = 3) => [
  ...Array.from({ length: rows + 1 }, (_, i) => line(100, 700 - i * 20, 100 + columns * 100, 700 - i * 20)),
  ...Array.from({ length: columns + 1 }, (_, i) => line(100 + i * 100, 700, 100 + i * 100, 700 - rows * 20)),
];
const row = (y: number, ...cells: string[]) =>
  cells.flatMap((cell, i) => (cell === '' ? [] : [text(110 + i * 100, y, cell)]));

describe('a table with lines', () => {
  it('is read with its columns, between the texts around it', async () => {
    const page = await read(
      text(100, 730, 'Homes by city'),
      box(100, 680, 300, 20, BLUE),
      ...grid(4),
      ...row(686, 'City', '2024', 'Change'),
      ...row(666, 'Lod', '3,144', '-7.1'),
      ...row(646, 'Eilat', '', '2.5'),
      ...row(626, 'Tel Aviv', '6,902', '(0.4)'),
      text(100, 580, 'Source: a survey'),
    );
    expect(page).toBe(
      'Homes by city\n\n| City | 2024 | Change |\n|---|---|---|\n| Lod | 3,144 | -7.1 |\n| Eilat |  | 2.5 |\n' +
        '| Tel Aviv | 6,902 | (0.4) |\n\nSource: a survey\n\n',
    );
  });

  it('puts a heading over several columns, and one of several lines, in each of its columns', async () => {
    const page = await read(
      line(100, 700, 400, 700),
      line(200, 680, 400, 680), // the first cell goes on below
      line(100, 660, 400, 660),
      line(100, 640, 400, 640),
      line(100, 700, 100, 640),
      line(200, 700, 200, 640),
      line(300, 680, 300, 640),
      line(400, 700, 400, 640),
      text(110, 685, 'Name of'),
      text(110, 670, 'the city'),
      text(290, 686, '2024'),
      ...row(666, '', 'Homes', 'Cost'),
      ...row(646, 'Lod', '5', '7'),
    );
    expect(page).toBe('| Name of the city | 2024 Homes | 2024 Cost |\n|---|---|---|\n| Lod | 5 | 7 |\n\n');
  });

  it('does not need lines on its left and right', async () => {
    const lines = [700, 680, 660, 640].map((y) => line(100, y, 300, y));
    const page = await read(
      ...lines,
      line(200, 700, 200, 640),
      ...row(686, 'a', '1'),
      ...row(666, 'b', '2'),
      ...row(646, 'c', '3'),
    );
    expect(page).toContain('| a | 1 |\n| b | 2 |\n| c | 3 |\n');
  });

  it('leaves out the button that floats over it', async () => {
    const round =
      '1 0.8 0 rg 180 652 m 190 640 l 230 640 l 240 640 250 650 250 660 c 250 670 l 180 670 l f 0 g';
    const page = await read(
      ...grid(3),
      ...row(686, 'a', 'one', 'x'),
      ...row(666, 'b', 'two', 'y'),
      ...row(646, 'c', '', 'z'),
      round,
      text(195, 645, 'Buy now'),
    );
    expect(page).toContain('| b | two | y |\n');
    expect(page).toContain('| c |  | z |\n');
    expect(page).toContain('Buy now');
  });

  it.each([
    ['a drawing with mostly empty places', [...grid(5), text(110, 686, 'A'), text(210, 606, 'B')]],
    ['a frame around text', [...grid(1, 1), text(110, 686, 'Only text')]],
    [
      'lines that cut through words',
      [...grid(2), text(170, 686, 'longer words that go on'), text(170, 666, 'longer words that go on')],
    ],
  ])('is not %s', async (_, commands) => {
    expect(await read(...commands)).not.toContain('|');
  });

  it.each([
    [
      'the lines between some of its rows are missing',
      [
        ...[700, 680, 600].map((y) => line(100, y, 400, y)),
        line(200, 700, 200, 600),
        line(300, 700, 300, 600),
        ...row(686, 'City', 'Homes', 'Cost'),
        ...row(666, 'Lod', '5', '7'),
        ...row(640, 'Eilat', '', '8'),
        ...row(614, 'Haifa', '6', '9'),
      ],
      'Haifa 6 9',
    ],
    [
      'the names of its rows are outside the lines',
      [
        ...grid(4, 2),
        ...row(686, 'Homes', 'Cost'),
        ...['Lod', 'Eilat', 'Haifa'].flatMap((name, i) => [
          text(40, 666 - i * 20, name),
          ...row(666 - i * 20, String(i + 4), String(i + 7)),
        ]),
      ],
      'Eilat 5 8',
    ],
  ])('stays as text when %s', async (_, commands, expected) => {
    const page = await read(...commands);
    expect(page).not.toContain('|');
    expect(page).toContain(expected);
  });

  it.each([
    ['Homes', '', '| City | Homes |  |\n| Lod | 5 | 7 |\n| Eilat | 4 | 8 |'],
    ['no data', 'Lod', '| Lod | no data |  |\n| Lod | 5 | 7 |\n| Eilat | 4 | 8 |'],
  ])('does not take a row of values for headings, below the joined cell "%s"', async (joined, name, rows) => {
    const page = await read(
      ...[700, 680, 660, 640].map((y) => line(100, y, 400, y)),
      ...[100, 200, 400].map((x) => line(x, 700, x, 640)),
      line(300, 680, 300, 640),
      ...row(686, name || 'City', joined),
      ...row(666, 'Lod', '5', '7'),
      ...row(646, 'Eilat', '4', '8'),
    );
    expect(page).toContain(rows);
  });

  it('keeps the spaces of text that is set tightly', async () => {
    const page = await read(
      '-1.2 Tw',
      ...grid(2),
      ...row(686, 'Tel Aviv', 'x', 'y'),
      ...row(666, 'New York', 'z', 'w'),
    );
    expect(page).toContain('| Tel Aviv | x | y |\n| New York | z | w |');
  });

  it('is fast on a page with very many lines', async () => {
    const start = performance.now();
    await read(
      ...Array.from({ length: 1000 }, (_, i) => line(20, 780 - i * 0.7, 600, 780 - i * 0.7)),
      ...Array.from({ length: 39 }, (_, i) => line(20 + i * 15, 780, 20 + i * 15, 100)),
      ...Array.from({ length: 60 }, (_, i) => text(20, 770 - i * 11, 'many words '.repeat(12), 8)),
    );
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe('a table without lines', () => {
  const body = [
    ...row(640, 'Mining', '0.00', '-0.67***', '0.08'),
    ...row(628, '', '(0.034)', '(0.041)', '(0.084)'),
    ...row(610, 'Industry and', '0.08***', '-0.79***', '0.07*'),
    text(110, 599, 'crafts'),
    ...row(580, 'Building', '-0.10***', '-0.84***', '-0.07*'),
  ];
  const band = box(100, 655, 400, 45, BLUE);

  it('is read below a coloured band with its headings', async () => {
    const page = await read(
      band,
      text(110, 688, 'Period'),
      text(205, 688, 'January 2018 to December 2023'),
      text(410, 688, 'Only 2023'),
      ...row(670, '', 'Felten', 'Webb', 'Felten'),
      ...row(659, '', '(2023)', '(2020)', '(2023)'),
      ...body,
      text(100, 540, 'Note: this line runs below all of the columns of the table, so it is not a row'),
    );
    expect(page).toBe(
      '| Period | January 2018 to December 2023 Felten (2023) | January 2018 to December 2023 Webb (2020) | Only 2023 Felten (2023) |\n|---|---|---|---|\n' +
        '| Mining | 0.00 | -0.67*** | 0.08 |\n|  | (0.034) | (0.041) | (0.084) |\n' +
        '| Industry and crafts | 0.08*** | -0.79*** | 0.07* |\n| Building | -0.10*** | -0.84*** | -0.07* |\n\n' +
        'Note: this line runs below all of the columns of the table, so it is not a row\n\n',
    );
  });

  const small = (y: number, ...cells: string[]) => row(y, ...cells).slice(0, 3);
  const cities = [
    ...small(640, 'Lod', '5', '7'),
    ...small(625, 'Eilat', '4', '8'),
    ...small(610, 'Haifa', '6', '9'),
  ];

  it('ends where the band of another table starts', async () => {
    const page = await read(
      band,
      ...small(670, 'City', 'Homes', 'Cost'),
      ...cities,
      box(100, 570, 400, 25, BLUE),
      ...small(578, 'City', 'Births', 'Deaths'),
      ...small(555, 'Lod', '51', '71'),
      ...small(540, 'Eilat', '41', '81'),
      ...small(525, 'Haifa', '61', '91'),
    );
    expect(page).toContain(
      '| Haifa | 6 | 9 |\n\n| City | Births | Deaths |\n|---|---|---|\n| Lod | 51 | 71 |',
    );
  });

  it('keeps the name of a section in a row of its own', async () => {
    const page = await read(
      band,
      ...small(670, 'City', 'Homes', 'Cost'),
      ...small(640, 'Lod', '5', '7'),
      ...small(627, 'Eilat', '4', '8'),
      text(110, 614, 'North'),
      ...small(601, 'Haifa', '6', '9'),
      ...small(588, 'Akko', '3', '2'),
    );
    expect(page).toContain('| Eilat | 4 | 8 |\n| North |  |  |\n| Haifa | 6 | 9 |');
  });

  const headings = row(670, 'Name', 'One', 'Two', 'Three');
  const prose = [
    'many words of a text',
    'that goes on below it',
    'for more than a line',
    'and is not a table',
  ];
  it.each([
    [
      'when a heading may belong to more columns than the one below it',
      [band, text(310, 688, '2018'), ...row(666, 'Name', 'One', 'Two', 'Three'), ...body],
    ],
    [
      'when a column of numbers has no heading and another one neither',
      [band, ...row(670, '', '', 'Two', 'Three'), ...body],
    ],
    ['without the band', [...headings, ...body]],
    [
      'when a heading is close above one of its columns',
      [band, text(312, 680, '2018'), ...row(668, 'Name', 'One', 'Two', 'Three'), ...body],
    ],
    [
      'when the names of the rows are beside the band',
      [box(200, 655, 300, 45, BLUE), ...row(670, '', 'One', 'Two', 'Three'), ...body],
    ],
    [
      'when a line can belong to the row above or below it',
      [
        band,
        ...headings,
        text(110, 646, 'Mining and'),
        ...row(640, '', '0.00', '-0.67', '0.08'),
        ...body.slice(4),
      ],
    ],
    [
      'when every second row is coloured',
      [
        ...row(690, 'City', 'Homes', 'Cost'),
        ...[0, 1, 2, 3, 4, 5].flatMap((i) => [
          ...(i % 2 === 0 ? [box(100, 665 - i * 15, 300, 15, '0.9 0.9 0.9')] : []),
          ...row(
            669 - i * 15,
            i === 0 ? 'Mining' : `City ${i}`,
            i === 0 ? '0.00' : String(i),
            i === 0 ? '-0.67' : String(i + 5),
          ),
        ]),
      ],
    ],
    ['when the band hides text that was there before', [...headings, band, ...body]],
    [
      'when the columns are ordinary text',
      [
        band,
        text(110, 670, 'News'),
        text(310, 670, 'Sport'),
        ...prose.flatMap((words, i) => [text(110, 640 - i * 12, words), text(310, 640 - i * 12, words)]),
      ],
    ],
  ])('stays as text %s', async (_, commands) => {
    const page = await read(...commands);
    expect(page).not.toContain('|');
    expect(page).toMatch(/0\.00 -0\.67|many words/);
  });
});
