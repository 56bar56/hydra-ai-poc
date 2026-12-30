import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { splitIntoChunks } from '../src/library/chunker.ts';
import { flattenTables, writeTable } from '../src/library/tables.ts';
import { queryTerms, toSearchText } from '../src/library/clean-text.ts';
import { FakeEmbedder, startApp, type HitsView, type TestApp } from './helpers/app.ts';

describe('search_files', () => {
  let app: TestApp;
  const embedder = new FakeEmbedder();
  beforeAll(async () => {
    app = await startApp({}, embedder);
    await app.addUpload('exact.txt', 'שורה ראשונה\nנוהל עבודה מהבית');
    await app.addUpload('prefix.txt', 'והנוהל החדש של הארגון');
    await app.addUpload('marks.txt', 'שָׁלוֹם עוֹלָם, מנכ״ל תל־אביב');
    await app.addUpload('mixed.md', 'The Hydra project מתחיל בינואר, ticket HR-2041');
  });
  afterAll(() => app.close());

  const search = async (query: string): Promise<HitsView['results']> =>
    (await app.tool('search_files', { query })).data.results;

  it('finds whole and partial Hebrew words', async () => {
    const names = (await search('נוהל')).map((hit) => hit.file_name);
    expect(names.slice(0, 2).sort()).toEqual(['exact.txt', 'prefix.txt']);
  });

  it('returns where the text is', async () => {
    const [hit] = await search('נוהל עבודה');
    expect(hit).toMatchObject({
      file_name: 'exact.txt',
      location: { kind: 'lines', label: 'lines 1-2', from_line: 1, to_line: 2 },
      text: 'שורה ראשונה\nנוהל עבודה מהבית',
    });
    expect(hit!.score).toBeGreaterThan(0);
  });

  it.each([
    ['שלום עולם', 'marks.txt'],
    ['מנכ"ל', 'marks.txt'],
    ['תל-אביב', 'marks.txt'],
    ['hydra בינואר', 'mixed.md'],
    ['hr-2041', 'mixed.md'],
  ])('finds %s', async (query, name) => {
    const [hit] = await search(query);
    expect(hit!.file_name).toBe(name);
  });

  it('gives the same results through the API', async () => {
    const { body } = await app.api(`/api/search?q=${encodeURIComponent('נוהל')}`);
    const texts = (await search('נוהל')).map((hit) => hit.text);
    expect(body.map((hit: { text: string }) => hit.text)).toEqual(texts);
    expect((await app.api('/api/search?q=x&limit=1')).body).toHaveLength(1);
  });

  it('rejects an empty query and a limit over 20', async () => {
    expect((await app.tool('search_files', { query: ' \u200f ' })).error).toMatch(/^INVALID_INPUT/);
    expect((await app.api('/api/search?q=x&limit=21')).body.error.code).toBe('INVALID_INPUT');
  });

  it('fails clearly when the embedding model is off', async () => {
    embedder.isDown = true;
    try {
      expect((await app.api('/api/search?q=x')).status).toBe(503);
    } finally {
      embedder.isDown = false;
    }
  });
});

it('cleans text for searching', () => {
  expect(toSearchText('\u202bשָׁלוֹם\u202c  ״צה״ל״ תל־אביב ABC')).toBe('שלום "צה"ל" תל-אביב abc');
  expect(queryTerms('מה זה צה״ל, a?')).toEqual(['צה"ל']);
  expect(queryTerms('What is it')).toEqual(['what', 'is', 'it']); // nothing else to search for
});

describe('splitIntoChunks', () => {
  const lines = Array.from({ length: 1000 }, (_, i) => `line ${i + 1} some words here\n`);

  it('covers all the text with the right line numbers', () => {
    const chunks = splitIntoChunks([
      { text: lines.join(''), location: { kind: 'lines', from: 1, to: 1000 } },
    ]);
    const seen = new Set<string>();
    for (const { text, location } of chunks) {
      expect(text.length).toBeLessThanOrEqual(1800);
      const numbers = [...text.matchAll(/line (\d+)/g)].map((match) => Number(match[1]));
      for (const number of numbers) seen.add(`${number}`);
      if (location.kind !== 'lines') throw new Error('wrong kind');
      expect(location.to).toBe(numbers.at(-1));
      expect(numbers[0]! - location.from).toBeLessThanOrEqual(1); // a chunk may start in the middle of a line
    }
    expect(seen.size).toBe(1000);
  });

  it('never crosses a page and handles text without spaces', () => {
    const chunks = splitIntoChunks([
      { text: 'a'.repeat(5000), location: { kind: 'page', page: 1 } },
      { text: '👋'.repeat(2000), location: { kind: 'page', page: 2 } },
    ]);
    for (const { text } of chunks) {
      expect(text).toMatch(/^(a+|(👋)+)$/u);
      expect(text.isWellFormed()).toBe(true);
    }
  });

  const location = { kind: 'slide' as const, slide: 1 };
  const chunksOf = (rows: string[][], headerRows: number) =>
    splitIntoChunks(
      writeTable({ rows, headerRows, isRightToLeft: true }).map((line) => ({ ...line, location })),
    ).map(({ text }) => text);

  it('gives each part of a long table its header and whole rows', () => {
    const rows = Array.from({ length: 200 }, (_, i) => [`name ${i}`, 'a. b | c', `end ${i}`]);
    for (const [chunks, header] of [
      [chunksOf([['Name', 'Text', 'End'], ...rows], 1), '| Name | Text | End |\n|---|---|---|\n'],
      [chunksOf(rows, 0), '|  |  |  |\n|---|---|---|\n'],
    ] as const) {
      const seen = new Set<string>();
      for (const text of chunks) {
        expect(text.startsWith(header)).toBe(true);
        expect(text.split('---|\n')).toHaveLength(2);
        for (const line of text.slice(header.length).trim().split('\n')) {
          expect(line).toMatch(/^\| name (\d+) \| a\. b \\\| c \| end \1 \|$/);
          seen.add(line);
        }
      }
      expect(seen.size).toBe(200);
    }
  });

  it('keeps the rest of a very long row in its column', () => {
    const long = 'word | '.repeat(700).trim();
    const chunks = chunksOf(
      [
        ['A', 'B', 'C'],
        ['short', 'row', '1'],
        ['first', long, 'last'],
      ],
      1,
    );
    expect(chunks.length).toBeGreaterThan(2);
    for (const text of chunks) expect(text).toMatch(/^\| A \| B \| C \|\n\|---\|---\|---\|\n\| /);
    // The second part starts with the whole row again, and the others are in it.
    for (const text of chunks.slice(2)) expect(text.split('\n')[2]).toMatch(/^\| \| (word|\\\|)/);
    expect(chunks.at(-1)).toMatch(/ \| last \|\n\n$/);
  });

  it.each([75, 85, 120, 300])('keeps a header of %i columns with its line of dashes', (columns) => {
    const wide = Array.from({ length: columns }, (_, i) => `a long column ${i}`);
    const table = writeTable({ rows: [wide, wide], headerRows: 1, isRightToLeft: false });
    const chunks = splitIntoChunks(
      [{ text: `${'intro '.repeat(60)}\n` }, ...table].map((line) => ({ ...line, location })),
    ).map(({ text }) => text);
    expect(chunks[0]).not.toContain('|');
    for (const text of chunks.slice(1)) expect(text).toMatch(/^\| a long column 0 \|.*\n\|---\|/);
    for (const column of wide) expect(chunks.join('')).toContain(column);
  });

  it('repeats only a part of a very wide header', () => {
    const wide = Array.from({ length: 400 }, (_, i) => `column ${i}`);
    const chunks = chunksOf([wide, wide, wide], 1);
    for (const text of chunks) {
      expect(text).toMatch(/^\| column 0 \|/);
      expect(text.length).toBeLessThan(1800 + 501 + 400 * 2);
    }
  });
});

describe('tables in a text', () => {
  const write = (rows: string[][], isRightToLeft = false) =>
    writeTable({ rows, headerRows: 0, isRightToLeft })
      .map(({ text }) => text)
      .join('');

  it('knows titles and a header with an empty first cell', () => {
    expect(write([['Year'], ['', 'Sales'], ['a', 'b']])).toBe(
      'Year\n|  |  |\n|---|---|\n|  | Sales |\n| a | b |\n\n',
    );
    expect(write([['', 'Title'], ['a'], ['b', 'c']])).toMatch(/^Title\na\n\|/);
    expect(
      write([
        ['', '', 'Title'],
        ['a', 'b', 'c'],
      ]),
    ).toMatch(/^Title\n\|/);
    expect(write([['a'], ['b']])).toBe('a\nb\n');
  });

  it('knows a header above numbers, but does not take a form for one', () => {
    const rows = [
      ['', 'Sales', 'Note'],
      ['a', '1,200', ''],
      ['b', '-5%', 'x'],
      ['c', '₪3.5', ''],
    ];
    expect(write(rows)).toMatch(/^\| {2}\| Sales \| Note \|\n\|---\|---\|---\|\n\| a \| 1,200 \|/);
    expect(write(rows.slice(1))).toMatch(/^\| {2}\| {2}\| {2}\|\n\|---/);
    const form = [
      ['Name', 'Dana'],
      ['ID', '123'],
      ['Phone', '050-1234567'],
      ['Age', '34'],
    ];
    expect(write(form)).toMatch(/^\| {2}\| {2}\|\n\|---\|---\|\n\| Name \| Dana \|/);
  });

  it('ignores an empty row that is marked as the header', () => {
    const lines = writeTable({
      rows: [
        ['', ''],
        ['a', 'b'],
      ],
      headerRows: 1,
      isRightToLeft: false,
    });
    expect(lines[0]!.text).toMatch(/^\| {2}\| {2}\|\n/);
  });

  it('keeps the columns of an English table with a Hebrew note', () => {
    const rows = [
      ['Year', 'Revenue', 'Note'],
      ['2024', '5', 'by דנה'],
      ['2025', '6', ''],
      ['2026', '7', ''],
    ];
    expect(write(rows)).toMatch(/^\| Year \| Revenue \| Note \|/);
  });

  it('is fast on cells with many spaces, and on very many rows', () => {
    const start = performance.now();
    const odd = `-${' '.repeat(50_000)}1${' '.repeat(50_000)}x`;
    write([
      ['a', 'b', 'c'],
      ['1', '2', odd],
      ['1', '-'.repeat(50_000), '1 '.repeat(50_000)],
      ['3', '4', '5'],
    ]);
    write(Array.from({ length: 150_000 }, () => ['a', 'b']));
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it('puts the names of the rows first in a Hebrew table that is stored from left to right', () => {
    const rows = [
      ['SD', 'n', 'משתנה'],
      ['0.1', '6', 'זכר'],
      ['0.2', '25', 'נקבה'],
      ['0.3', '31', 'גיל'],
    ];
    expect(write(rows)).toBe(
      '| משתנה | n | SD |\n|---|---|---|\n| זכר | 6 | 0.1 |\n| נקבה | 25 | 0.2 |\n| גיל | 31 | 0.3 |\n\n',
    );
    expect(write(rows, true)).toMatch(/^\| SD \| n \| משתנה \|/);
  });

  it('is searched without its signs, and other text stays as it is', () => {
    const table = write([
      ['a|b', '1'],
      ['c', '2'],
    ]);
    expect(flattenTables(`Title\n${table}After | it`)).toBe('Title\na|b | 1\nc | 2\n\nAfter | it');
    expect(flattenTables('| a | b |\n|---|---|\n| - | - |\n| c | d |')).toBe('a | b\n- | -\nc | d');
    expect(flattenTables('| a | b |\nx | y\n---')).toBe('| a | b |\nx | y\n---');
  });
});
