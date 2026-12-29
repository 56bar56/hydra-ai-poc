import { splitWords } from '../library/clean-text.ts';
import { LibraryError } from '../library/errors.ts';
import type { LibraryStore } from '../library/store.ts';
import type {
  Chunk,
  ChunkHit,
  CollectionRecord,
  FileContent,
  FileRecord,
  Section,
} from '../library/types.ts';

interface StoredChunk {
  chunk: Omit<Chunk, 'embedding'>;
  vector: Float32Array;
}

interface StoredFile {
  record: FileRecord;
  sections: Section[];
  chunks: StoredChunk[];
  progress: { key: string; embeddings: number[][] } | null;
}

// A partial match must always score lower than an exact one. See scoreTerm.
const PARTIAL_WEIGHT = 0.4;

/** Keeps everything in memory. The library is empty after a restart. */
export class MemoryStore implements LibraryStore {
  /** In the order they were added. */
  readonly #files = new Map<string, StoredFile>();
  readonly #collections = new Map<string, CollectionRecord>();

  async whenWritable(): Promise<void> {}

  async createFile(file: FileRecord): Promise<void> {
    if (this.#files.has(file.id)) throw new Error(`File ${file.id} already exists`);
    this.#files.set(file.id, { record: structuredClone(file), sections: [], chunks: [], progress: null });
  }

  async updateFile(id: string, changes: Partial<Omit<FileRecord, 'id'>>): Promise<void> {
    const file = this.#files.get(id);
    if (!file) return;
    if (changes.sha256 !== undefined && changes.sha256 !== file.record.sha256) file.progress = null;
    file.record = structuredClone({ ...file.record, ...changes });
  }

  async getFile(id: string): Promise<FileRecord | null> {
    return this.#find((record) => record.id === id);
  }

  async findBySourcePath(path: string): Promise<FileRecord | null> {
    return this.#find((record) => record.sourcePath === path);
  }

  async findByHash(sha256: string): Promise<FileRecord | null> {
    return this.#find((record) => record.sha256 === sha256 && record.origin !== 'saved_text');
  }

  async findSavedTextByName(name: string): Promise<FileRecord | null> {
    const wanted = name.toLowerCase();
    return this.#find((record) => record.origin === 'saved_text' && record.name.toLowerCase() === wanted);
  }

  async listFiles(
    offset: number,
    limit: number,
    fileIds?: string[],
  ): Promise<{ files: FileRecord[]; total: number }> {
    const newestFirst = [...this.#files.values()].filter(isIn(fileIds)).reverse();
    const files = newestFirst.slice(offset, offset + limit).map((file) => structuredClone(file.record));
    return { files, total: newestFirst.length };
  }

  async commitContent(file: FileRecord, content: FileContent): Promise<void> {
    const stored = this.#files.get(file.id);
    if (!stored) throw new LibraryError('FILE_NOT_FOUND', `The file "${file.name}" was deleted.`);
    const chunks = content.chunks.map(({ embedding, ...chunk }) => ({
      chunk,
      vector: toUnitVector(embedding),
    }));
    stored.record = structuredClone(file);
    stored.sections = content.sections;
    stored.chunks = chunks;
    stored.progress = null;
  }

  async saveProgress(fileId: string, key: string, start: number, embeddings: number[][]): Promise<void> {
    const file = this.#files.get(fileId);
    if (!file) return;
    if (file.progress?.key !== key) file.progress = { key, embeddings: [] };
    for (const [i, embedding] of embeddings.entries()) file.progress.embeddings[start + i] = embedding;
  }

  async getProgress(fileId: string, key: string): Promise<number[][]> {
    const progress = this.#files.get(fileId)?.progress;
    if (progress?.key !== key) return [];
    const missing = progress.embeddings.findIndex((embedding) => embedding === undefined);
    return missing === -1 ? [...progress.embeddings] : progress.embeddings.slice(0, missing);
  }

  async getSections(fileId: string): Promise<Section[]> {
    return this.#files.get(fileId)?.sections ?? [];
  }

  async deleteFile(id: string): Promise<boolean> {
    for (const collection of this.#collections.values()) {
      collection.fileIds = collection.fileIds.filter((fileId) => fileId !== id);
    }
    return this.#files.delete(id);
  }

  async listCollections(): Promise<CollectionRecord[]> {
    return structuredClone([...this.#collections.values()]);
  }

  async createCollection(collection: CollectionRecord): Promise<void> {
    this.#collections.set(collection.id, structuredClone(collection));
  }

  async updateCollection(
    id: string,
    changes: Partial<Pick<CollectionRecord, 'name' | 'description'>>,
  ): Promise<void> {
    const collection = this.#collections.get(id);
    if (collection) Object.assign(collection, changes);
  }

  async deleteCollection(id: string): Promise<boolean> {
    return this.#collections.delete(id);
  }

  async setFileCollections(fileId: string, collectionIds: string[]): Promise<void> {
    for (const collection of this.#collections.values()) {
      const others = collection.fileIds.filter((id) => id !== fileId);
      collection.fileIds = collectionIds.includes(collection.id) ? [...others, fileId] : others;
    }
  }

  async searchByMeaning(embedding: number[], limit: number, fileIds?: string[]): Promise<ChunkHit[]> {
    const query = toUnitVector(embedding);
    return this.#rank(limit, fileIds, ({ vector }) => {
      let similarity = 0;
      for (let i = 0; i < query.length; i++) similarity += query[i]! * vector[i]!;
      return similarity;
    });
  }

  async searchByWords(terms: string[], limit: number, fileIds?: string[]): Promise<ChunkHit[]> {
    const chunks = this.#readyFiles(fileIds).flatMap((file) => file.chunks);
    // Rare terms count for more.
    const weights = terms.map((term) => {
      const matches = chunks.filter(({ chunk }) => chunk.searchText.includes(term)).length;
      return { term, weight: Math.log(1 + chunks.length / (matches + 0.5)) };
    });
    return this.#rank(limit, fileIds, ({ chunk }) => {
      const present = weights.filter(({ term }) => chunk.searchText.includes(term));
      if (present.length === 0) return -Infinity;
      const words = splitWords(chunk.searchText);
      return present.reduce((score, { term, weight }) => score + weight * scoreTerm(term, words), 0);
    });
  }

  async close(): Promise<void> {
    this.#files.clear();
    this.#collections.clear();
  }

  #find(matches: (record: FileRecord) => boolean): FileRecord | null {
    for (const { record } of this.#files.values()) if (matches(record)) return structuredClone(record);
    return null;
  }

  #readyFiles(fileIds?: string[]): StoredFile[] {
    return [...this.#files.values()].filter(isIn(fileIds)).filter((file) => file.record.status === 'ready');
  }

  #rank(limit: number, fileIds: string[] | undefined, score: (chunk: StoredChunk) => number): ChunkHit[] {
    return this.#readyFiles(fileIds)
      .flatMap((file) => file.chunks.map((stored) => ({ stored, file, score: score(stored) })))
      .filter((hit) => hit.score !== -Infinity)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ stored, file }) => ({ chunk: structuredClone(stored.chunk), fileName: file.record.name }));
  }
}

/** Without a list, every file is in it. With an empty list, no file is. */
function isIn(fileIds?: string[]): (file: StoredFile) => boolean {
  const ids = fileIds && new Set(fileIds);
  return ({ record }) => !ids || ids.has(record.id);
}

/** More matches score higher, but with smaller and smaller steps. */
function scoreTerm(term: string, words: string[]): number {
  const exact = words.filter((word) => word === term).length;
  if (exact > 0) return exact / (exact + 1);
  const partial = Math.max(1, words.filter((word) => word.includes(term)).length);
  return (partial / (partial + 1)) * PARTIAL_WEIGHT;
}

/** Uses plain loops, because `Float32Array.from` with a callback is slow enough to freeze the server. */
function toUnitVector(values: number[]): Float32Array {
  let sum = 0;
  for (const value of values) sum += value * value;
  const length = Math.sqrt(sum) || 1;
  const vector = new Float32Array(values.length);
  for (const [index, value] of values.entries()) vector[index] = value / length;
  return vector;
}
