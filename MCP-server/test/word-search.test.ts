import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMBEDDING_MODEL, makeDocuments, makeQuestions } from '../bench/generated-library.ts';
import { queryTerms, splitWords, toSearchText } from '../src/library/clean-text.ts';
import type { LibraryStore } from '../src/library/store.ts';
import { MemoryStore } from '../src/stores/memory-store.ts';
import { PostgresStore } from '../src/stores/postgres-store.ts';
import { createDatabase } from './helpers/database.ts';

const CHUNKS = 1000;
const LIMITS = [1, 40, CHUNKS];

// The memory store reads every passage and counts every word, so it is slow but simple. PostgreSQL takes
// shortcuts, and must still find the same passages in the same order.
describe('word search in PostgreSQL', () => {
  let database: Awaited<ReturnType<typeof createDatabase>>;
  let postgres: PostgresStore;
  const memory = new MemoryStore();
  const documents = [...makeDocuments(CHUNKS)];

  beforeAll(async () => {
    database = await createDatabase();
    postgres = await PostgresStore.open({ databaseUrl: database.url, embeddingModel: EMBEDDING_MODEL });
    await onBoth(async (store) => {
      for (const { file, content } of documents) {
        await store.createFile(file);
        await store.commitContent(file, content);
      }
    });
  }, 120_000);
  afterAll(async () => {
    await postgres?.close();
    await database?.drop();
  });

  const onBoth = async (action: (store: LibraryStore) => Promise<void>) => {
    for (const store of [memory, postgres]) await action(store);
  };
  const expectSameHits = async (terms: string[], fileIds?: string[]) => {
    for (const limit of LIMITS) {
      const [expected, found] = await Promise.all(
        [memory, postgres].map((store) => store.searchByWords(terms, limit, fileIds)),
      );
      expect(found, `${terms.join(' ')}, limit ${limit}`).toEqual(expected);
    }
  };
  const { ordinary, twoLetters } = makeQuestions();
  const questions = [...ordinary, ...twoLetters].map(({ text }) => queryTerms(text));

  it('gives the same hits in the same order for the questions of the benchmark', async () => {
    for (const terms of questions) await expectSameHits(terms);
  });

  it('gives the same hits for parts of words, from one letter to a whole word', async () => {
    const words = documents.flatMap(({ content }) => splitWords(content.chunks[7]!.searchText).slice(0, 4));
    const parts = words.flatMap((word) => [word.slice(0, 1), word.slice(1, 3), word.slice(1), word]);
    for (const part of new Set(parts)) await expectSameHits([part]);
    await expectSameHits([...new Set(parts)].slice(0, 32));
  });

  it('gives the same hits for terms that are not one word, or are nowhere', async () => {
    const { searchText } = documents[1]!.content.chunks[3]!;
    for (const term of [searchText.slice(40, 60), '. ', '%', 'אין-כזה', 'zzzzzz']) {
      await expectSameHits([term]);
      await expectSameHits([term, 'hr']);
    }
  });

  it('gives the same hits in chosen files, and after files are replaced, hidden and deleted', async () => {
    const [first, second, third, , last] = documents;
    const chosen = [first!.file.id, third!.file.id];
    for (const terms of questions) await expectSameHits(terms, chosen);

    const texts = ['hr hr HR-2041 (hr)', 'chrome, shrhr', 'דף והדף דפדף', 'a.b_c hr'];
    const chunks = texts.map((text, i) => ({
      ...second!.content.chunks[i]!,
      text,
      searchText: toSearchText(text),
    }));
    await onBoth(async (store) => {
      await store.commitContent(second!.file, { ...second!.content, chunks });
      await store.updateFile(third!.file.id, { status: 'processing' });
      await store.deleteFile(last!.file.id);
    });
    for (const terms of questions) await expectSameHits(terms);
    for (const term of ['hr', 'hr-2041', 'דף', 'b_c', '204', 'r']) await expectSameHits([term]);
  });
});
