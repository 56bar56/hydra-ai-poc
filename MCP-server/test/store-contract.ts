import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { toSearchText } from '../src/library/clean-text.ts';
import type { LibraryStore } from '../src/library/store.ts';
import type { FileContent, FileRecord, Location, Warning } from '../src/library/types.ts';

const WARNING: Warning = {
  code: 'UNREAD_PICTURES',
  message: 'note',
  count: 1,
  locations: [{ kind: 'page', page: 3 }],
};

/** The rules every store must follow. Each check gets a new, empty store. */
export const STORE_CHECKS: Record<string, (store: LibraryStore) => Promise<void>> = {
  'returns what was stored': async (store) => {
    const file = record({ name: 'נוהל.pdf', warnings: [WARNING], error: { code: 'X', message: 'why' } });
    await store.createFile(file);
    assert.deepEqual(await store.getFile(file.id), file);
    assert.equal(await store.getFile(randomUUID()), null);
    const replacement = { name: 'חדש.pdf', status: 'failed' as const, error: { code: 'X', message: 'why' } };
    const changes = { version: 3, versionCreatedAt: '2026-03-03T00:00:00.000Z', replacement };
    await store.updateFile(file.id, changes);
    assert.deepEqual(await store.getFile(file.id), { ...file, ...changes });
    await store.updateFile(file.id, { replacement: null });
    assert.equal((await store.getFile(file.id))?.replacement, null);
  },

  'finds nothing for an ID that is not a UUID': async (store) => {
    assert.equal(await store.getFile('abc'), null);
    assert.equal(await store.getFile('a\0b'), null);
    assert.equal(await store.deleteFile('abc'), false);
    assert.deepEqual(await store.getSections('abc'), []);
  },

  'keeps where every passage is': async (store) => {
    const locations: Location[] = [
      { kind: 'lines', from: 3, to: 9, headings: ['Leave', 'חופשה'] },
      { kind: 'page', page: 12 },
      { kind: 'slide', slide: 4 },
      { kind: 'sheet', sheet: 'תקציב "2026"', fromRow: 2, toRow: 40 },
      { kind: 'section', headings: ['A \\ B', 'פרק ב'], fromParagraph: 1, toParagraph: 5 },
    ];
    const file = record();
    await store.createFile(file);
    const data = content(
      file.id,
      locations.map((_, i) => `passage ${i}`),
    );
    for (const [i, location] of locations.entries()) {
      data.sections[i]!.location = location;
      data.chunks[i]!.location = location;
    }
    await store.commitContent(file, data);
    assert.deepEqual(await store.getSections(file.id), data.sections);
    for (const [i, location] of locations.entries()) {
      assert.deepEqual((await store.searchByWords([`${i}`], 1))[0]?.chunk.location, location);
    }
    const byMeaning = await store.searchByMeaning(vector(1), 10);
    assert.deepEqual(
      byMeaning.map((hit) => hit.chunk.location),
      locations,
    );
  },

  'changes only the given fields': async (store) => {
    const file = record();
    await store.createFile(file);
    await store.updateFile(file.id, { progress: { stage: 'embedding', percent: 40 } });
    assert.deepEqual(await store.getFile(file.id), {
      ...file,
      progress: { stage: 'embedding', percent: 40 },
    });
    await store.updateFile(file.id, {});
    await store.updateFile(randomUUID(), { status: 'failed' }); // an unknown file is ignored
    assert.equal((await store.listFiles(0, 10)).total, 1);
  },

  'allows equal hashes and finds the oldest': async (store) => {
    const saved = record({ origin: 'saved_text', sha256: 'same' });
    const older = record({ sha256: 'same' });
    const newer = record({ sha256: 'same' });
    for (const file of [saved, older, newer]) await store.createFile(file);
    assert.equal((await store.findByHash('same'))?.id, older.id);
    assert.equal(await store.findByHash('other'), null);
  },

  'finds files by path and saved texts by name': async (store) => {
    const onDisk = record({ origin: 'path', sourcePath: 'C:\\docs\\Notes.md', name: 'Notes.md' });
    const saved = record({ origin: 'saved_text', name: 'Notes.md' });
    for (const file of [onDisk, saved]) await store.createFile(file);
    assert.equal((await store.findBySourcePath('C:\\docs\\Notes.md'))?.id, onDisk.id);
    assert.equal(await store.findBySourcePath('C:\\docs'), null);
    assert.equal((await store.findSavedTextByName('nOTES.md'))?.id, saved.id);
    assert.equal(await store.findSavedTextByName('N%tes.md'), null);
  },

  'lists the newest first, in pages': async (store) => {
    const files = Array.from({ length: 5 }, (_, i) =>
      record({ createdAt: `2026-01-0${i + 1}T00:00:00.000Z` }),
    );
    for (const file of files) await store.createFile(file);
    const page = await store.listFiles(1, 2);
    assert.equal(page.total, 5);
    assert.deepEqual(
      page.files.map((file) => file.id),
      [files[3]!.id, files[2]!.id],
    );
    assert.deepEqual((await store.listFiles(10, 2)).files, []);
  },

  'replaces all content at once': async (store) => {
    const file = await add(store, ['old one', 'old two']);
    const newer = { ...file, sha256: 'new', updatedAt: '2026-02-02T00:00:00.000Z' };
    await store.commitContent(newer, content(file.id, ['new one']));
    assert.deepEqual(await store.getFile(file.id), newer);
    assert.deepEqual(
      (await store.getSections(file.id)).map((section) => section.text),
      ['new one'],
    );
    assert.deepEqual(await wordHits(store, 'old'), []);
    assert.equal((await store.searchByMeaning(vector(1), 10)).length, 1);
  },

  'keeps collections, and takes deleted files out of them': async (store) => {
    const [a, b] = [record(), record()];
    for (const file of [a, b]) await store.createFile(file);
    const first = {
      id: randomUUID(),
      name: 'נהלי HR',
      description: '',
      fileIds: [],
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const second = { ...first, id: randomUUID(), name: 'Second', createdAt: '2026-01-02T00:00:00.000Z' };
    for (const collection of [first, second]) await store.createCollection(collection);
    const files = async () => (await store.listCollections()).map(({ fileIds }) => fileIds);

    await store.setFileCollections(a.id, [first.id, second.id, second.id]);
    await store.setFileCollections(b.id, [second.id]);
    assert.deepEqual(await files(), [[a.id], [a.id, b.id]]);
    await store.setFileCollections(b.id, []);
    await store.updateCollection(first.id, { description: 'HR' });
    assert.deepEqual((await store.listCollections())[0], { ...first, description: 'HR', fileIds: [a.id] });
    await store.deleteFile(a.id);
    assert.deepEqual(await files(), [[], []]);
    assert.equal(await store.deleteCollection(first.id), true);
    assert.equal(await store.deleteCollection(first.id), false);
    assert.equal((await store.listFiles(0, 10)).total, 1);
  },

  'searches and lists only the given files': async (store) => {
    const wanted = await add(store, ['one match']);
    for (let i = 0; i < 5; i++) await add(store, ['match match match']);
    const only = [wanted.id, randomUUID(), 'a\0b']; // unknown IDs are ignored
    for (const hits of [
      await store.searchByWords(['match'], 1, only),
      await store.searchByMeaning(vector(1), 1, only),
    ]) {
      assert.deepEqual(
        hits.map(({ chunk }) => chunk.fileId),
        [wanted.id],
      );
    }
    assert.equal((await store.listFiles(0, 10, only)).total, 1);
    // An empty list means no files. It must never mean all of them.
    assert.deepEqual(await store.searchByWords(['match'], 9, []), []);
    assert.deepEqual(await store.searchByMeaning(vector(1), 9, []), []);
    assert.equal((await store.listFiles(0, 10, [])).total, 0);
  },

  'keeps the old content when a replacement fails': async (store) => {
    const file = await add(store, ['old text']);
    const broken = content(file.id, ['new text', 'more']);
    // Reading the last chunk fails, after the first one may have been written.
    Object.defineProperty(broken.chunks[1], 'embedding', {
      enumerable: true,
      get: () => {
        throw new Error('broken chunk');
      },
    });
    await assert.rejects(store.commitContent({ ...file, sha256: 'new' }, broken));
    assert.deepEqual(await store.getFile(file.id), file);
    assert.deepEqual(await wordHits(store, 'text'), ['old text']);
  },

  'does not bring back a deleted file': async (store) => {
    const file = record({ status: 'processing' });
    await store.createFile(file);
    assert.equal(await store.deleteFile(file.id), true);
    await assert.rejects(store.commitContent({ ...file, status: 'ready' }, content(file.id, ['late'])));
    assert.equal(await store.getFile(file.id), null);
    assert.deepEqual(await wordHits(store, 'late'), []);
  },

  'keeps saved progress until the content is complete': async (store) => {
    const file = record({ status: 'processing' });
    const other = record({ status: 'processing' });
    for (const each of [file, other]) await store.createFile(each);
    assert.deepEqual(await store.getProgress(file.id, 'a'), []);
    await store.saveProgress(file.id, 'a', 0, [vector(1), vector(2)]);
    await store.saveProgress(other.id, 'a', 0, [vector(9)]);
    await store.saveProgress(file.id, 'a', 2, [vector(3)]);
    await store.saveProgress(file.id, 'a', 2, [vector(4)]); // the same step again
    assert.deepEqual(await store.getProgress(file.id, 'a'), [vector(1), vector(2), vector(4)]);

    // It is not content yet.
    assert.deepEqual(await store.searchByMeaning(vector(1), 10), []);
    assert.deepEqual(await store.getSections(file.id), []);

    await store.commitContent({ ...file, status: 'ready' }, content(file.id, ['done']));
    assert.deepEqual(await store.getProgress(file.id, 'a'), []);
    assert.deepEqual(await store.getProgress(other.id, 'a'), [vector(9)]);
  },

  'returns saved progress only up to a gap': async (store) => {
    const file = record({ status: 'processing' });
    await store.createFile(file);
    await store.saveProgress(file.id, 'a', 2, [vector(3)]);
    assert.deepEqual(await store.getProgress(file.id, 'a'), []);
    await store.saveProgress(file.id, 'a', 0, [vector(1)]);
    assert.deepEqual(await store.getProgress(file.id, 'a'), [vector(1)]);
  },

  'never mixes saved progress of different content': async (store) => {
    const file = record({ status: 'processing' });
    await store.createFile(file);
    await store.saveProgress(file.id, 'a', 0, [vector(1), vector(2)]);
    assert.deepEqual(await store.getProgress(file.id, 'b'), []);
    await store.saveProgress(file.id, 'b', 0, [vector(3)]);
    assert.deepEqual(await store.getProgress(file.id, 'b'), [vector(3)]);
    assert.deepEqual(await store.getProgress(file.id, 'a'), []);
  },

  'removes saved progress with its content or its file': async (store) => {
    const file = record({ status: 'processing' });
    await store.createFile(file);
    await store.saveProgress(file.id, 'a', 0, [vector(1)]);
    await store.updateFile(file.id, { sha256: file.sha256, status: 'failed' }); // the same content
    assert.deepEqual(await store.getProgress(file.id, 'a'), [vector(1)]);
    await store.updateFile(file.id, { sha256: 'other' });
    assert.deepEqual(await store.getProgress(file.id, 'a'), []);

    await store.saveProgress(file.id, 'a', 0, [vector(1)]);
    await store.deleteFile(file.id);
    await store.saveProgress(file.id, 'a', 1, [vector(2)]); // too late, so it is ignored
    assert.deepEqual(await store.getProgress(file.id, 'a'), []);
    await store.createFile(file);
    assert.deepEqual(await store.getProgress(file.id, 'a'), []);
  },

  'deletes everything about a file': async (store) => {
    const file = await add(store, ['secret words']);
    const other = await add(store, ['other words']);
    assert.equal(await store.deleteFile(file.id), true);
    assert.equal(await store.deleteFile(file.id), false);
    assert.deepEqual(await store.getSections(file.id), []);
    assert.deepEqual(await wordHits(store, 'words'), ['other words']);
    const byMeaning = await store.searchByMeaning(vector(1), 10);
    assert.deepEqual(
      byMeaning.map((hit) => hit.chunk.fileId),
      [other.id],
    );
  },

  'searches only ready files': async (store) => {
    const file = await add(store, ['hidden words']);
    await store.updateFile(file.id, { status: 'processing' });
    assert.deepEqual(await wordHits(store, 'hidden'), []);
    assert.deepEqual(await store.searchByMeaning(vector(1), 10), []);
  },

  'returns complete hits': async (store) => {
    const file = record({ name: 'דוח.xlsx', type: 'xlsx' });
    await store.createFile(file);
    const data = content(file.id, ['שורה ראשונה']);
    data.chunks[0]!.location = { kind: 'sheet', sheet: 'גיליון', fromRow: 2, toRow: 9 };
    await store.commitContent(file, data);
    const { embedding: _, ...chunk } = data.chunks[0]!;
    assert.deepEqual(await store.searchByWords(['שורה'], 5), [{ chunk, fileName: 'דוח.xlsx' }]);
    assert.deepEqual(await store.searchByMeaning(vector(1), 5), [{ chunk, fileName: 'דוח.xlsx' }]);
  },

  'orders meaning by direction, not by size': async (store) => {
    const file = record();
    await store.createFile(file);
    const data = content(file.id, ['far', 'near', 'nearest']);
    data.chunks[0]!.embedding = vector(0, 100);
    data.chunks[1]!.embedding = vector(0.5, 1);
    data.chunks[2]!.embedding = vector(1, 0.1);
    await store.commitContent(file, data);
    const hits = await store.searchByMeaning(vector(1), 2);
    assert.deepEqual(
      hits.map((hit) => hit.chunk.text),
      ['nearest', 'near'],
    );
  },

  'matches parts of Hebrew words, exact words first': async (store) => {
    await add(store, ['והנוהל החדש']);
    await add(store, ['נוהל עבודה']);
    await add(store, ['משהו אחר']);
    assert.deepEqual(await wordHits(store, 'נוהל'), ['נוהל עבודה', 'והנוהל החדש']);
  },

  'finds short words and any of several terms': async (store) => {
    await add(store, ['יש גן ליד הבית']);
    await add(store, ['project HR-2041 budget']);
    assert.deepEqual(await wordHits(store, 'גן'), ['יש גן ליד הבית']);
    assert.deepEqual((await wordHits(store, 'גן', 'budget')).length, 2);
    assert.deepEqual(await wordHits(store, 'budget', 'hr-2041', 'גן'), [
      'project HR-2041 budget',
      'יש גן ליד הבית',
    ]);
  },

  'treats special characters in a query as text': async (store) => {
    await add(store, ['plain text']);
    for (const term of ['%', '_', '"', "'", '*', 'a OR b', 'NEAR(', '-x', "'; drop table files; --"]) {
      assert.deepEqual(await wordHits(store, term), [], term);
    }
    assert.deepEqual(await store.searchByWords([], 5), []);
  },

  'finds special characters that are in the text': async (store) => {
    const texts = ['grew 100% fast', 'grew 100 percent', 'snake_case', 'snakeXcase', 'c:\\temp', 'c:temp'];
    await add(store, [...texts, 'he said "yes"', "it's fine", 'its fine']);
    assert.deepEqual(await wordHits(store, '100%'), ['grew 100% fast']);
    assert.deepEqual(await wordHits(store, 'snake_case'), ['snake_case']);
    assert.deepEqual(await wordHits(store, 'c:\\temp'), ['c:\\temp']);
    assert.deepEqual(await wordHits(store, '"yes"'), ['he said "yes"']);
    assert.deepEqual(await wordHits(store, "it's"), ["it's fine"]);
  },

  'keeps the best results within the limit': async (store) => {
    await add(
      store,
      Array.from({ length: 30 }, (_, i) => (i === 20 ? 'budget' : `budgetary ${i}`)),
    );
    const hits = await store.searchByWords(['budget'], 3);
    assert.equal(hits.length, 3);
    assert.equal(hits[0]!.chunk.text, 'budget');
  },
};

function record(changes: Partial<FileRecord> = {}): FileRecord {
  return {
    id: randomUUID(),
    name: 'file.txt',
    type: 'text',
    origin: 'upload',
    sourcePath: null,
    sizeBytes: 10,
    sha256: randomUUID(),
    status: 'ready',
    progress: null,
    error: null,
    warnings: [],
    version: 1,
    versionCreatedAt: '2026-01-01T00:00:00.000Z',
    replacement: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...changes,
  };
}

function content(fileId: string, texts: string[]): FileContent {
  return {
    embeddingModel: 'test',
    sections: texts.map((text, i) => ({ text, location: { kind: 'page', page: i + 1 } })),
    chunks: texts.map((text, i) => ({
      id: randomUUID(),
      fileId,
      position: i,
      text,
      searchText: toSearchText(text),
      location: { kind: 'page', page: i + 1 },
      embedding: vector(1),
    })),
  };
}

/** A 1024-number vector whose direction depends on the first two numbers. */
function vector(first: number, second = 0): number[] {
  return [first, second, ...new Array<number>(1022).fill(0)];
}

async function add(store: LibraryStore, texts: string[]): Promise<FileRecord> {
  const file = record();
  await store.createFile(file);
  await store.commitContent(file, content(file.id, texts));
  return file;
}

async function wordHits(store: LibraryStore, ...terms: string[]): Promise<string[]> {
  return (await store.searchByWords(terms, 10)).map((hit) => hit.chunk.text);
}
