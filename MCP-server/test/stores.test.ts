import { describe, expect, it } from 'vitest';
import type { FileContent, FileRecord } from '../src/library/types.ts';
import { STORES } from '../src/stores/index.ts';
import { MemoryStore } from '../src/stores/memory-store.ts';
import { createDatabase } from './helpers/database.ts';
import { STORE_CHECKS } from './store-contract.ts';

// A new store added to STORES is checked here without further changes.
describe.each(Object.entries(STORES))('the %s store', (name, create) => {
  it.each(Object.entries(STORE_CHECKS))('%s', async (_check, run) => {
    const database = name === 'memory' ? null : await createDatabase();
    try {
      const store = await create({ databaseUrl: database?.url, embeddingModel: 'test' });
      try {
        await run(store);
      } finally {
        await store.close();
      }
    } finally {
      await database?.drop();
    }
  });
});

describe('the checks notice a broken store', () => {
  const failures = async (Store: typeof MemoryStore) => {
    const failed: string[] = [];
    for (const [name, run] of Object.entries(STORE_CHECKS))
      await run(new Store()).catch(() => failed.push(name));
    return failed;
  };

  it('that brings back deleted files', async () => {
    class Broken extends MemoryStore {
      override async commitContent(file: FileRecord, content: FileContent) {
        if (!(await this.getFile(file.id))) await this.createFile(file);
        await super.commitContent(file, content);
      }
    }
    expect(await failures(Broken)).toEqual(['does not bring back a deleted file']);
  });

  it('that only finds whole words', async () => {
    class Broken extends MemoryStore {
      override async searchByWords(terms: string[], limit: number) {
        const hits = await super.searchByWords(terms, limit);
        return hits.filter(({ chunk }) => terms.some((term) => chunk.searchText.split(' ').includes(term)));
      }
    }
    expect(await failures(Broken)).toContain('matches parts of Hebrew words, exact words first');
  });
});
