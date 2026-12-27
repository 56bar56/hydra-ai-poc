import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { splitIntoChunks } from '../src/library/chunker.ts';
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
    expect(body.results).toEqual(await search('נוהל'));
    expect((await app.api('/api/search?q=x&limit=1')).body.results).toHaveLength(1);
  });

  it('rejects an empty query and a limit over 20', async () => {
    expect((await app.tool('search_files', { query: ' \u200f ' })).error).toMatch(/^INVALID_INPUT/);
    expect((await app.api('/api/search?q=')).body.error.code).toBe('INVALID_INPUT');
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
});
