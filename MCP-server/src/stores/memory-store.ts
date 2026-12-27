import { splitWords } from '../library/clean-text.ts';
import { LibraryError } from '../library/errors.ts';
import type { LibraryStore } from '../library/store.ts';
import type { Chunk, ChunkHit, FileContent, FileRecord, Section } from '../library/types.ts';

interface StoredChunk {
  chunk: Omit<Chunk, 'embedding'>;
  vector: Float32Array;
}

interface StoredFile {
  record: FileRecord;
  sections: Section[];
  chunks: StoredChunk[];
}

// A partial match must always score lower than an exact one. See scoreTerm.
const PARTIAL_WEIGHT = 0.4;

/** Keeps everything in memory. The library is empty after a restart. */
export class MemoryStore implements LibraryStore {
  /** In the order they were added. */
  readonly #files = new Map<string, StoredFile>();

  async createFile(file: FileRecord): Promise<void> {
    if (this.#files.has(file.id)) throw new Error(`File ${file.id} already exists`);
    this.#files.set(file.id, { record: structuredClone(file), sections: [], chunks: [] });
  }

  async updateFile(id: string, changes: Partial<Omit<FileRecord, 'id'>>): Promise<void> {
    const file = this.#files.get(id);
    if (file) file.record = structuredClone({ ...file.record, ...changes });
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

  async listFiles(offset: number, limit: number): Promise<{ files: FileRecord[]; total: number }> {
    const newestFirst = [...this.#files.values()].reverse();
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
  }

  async getSections(fileId: string): Promise<Section[]> {
    return this.#files.get(fileId)?.sections ?? [];
  }

  async deleteFile(id: string): Promise<boolean> {
    return this.#files.delete(id);
  }

  async searchByMeaning(embedding: number[], limit: number): Promise<ChunkHit[]> {
    const query = toUnitVector(embedding);
    return this.#rank(limit, ({ vector }) => {
      let similarity = 0;
      for (let i = 0; i < query.length; i++) similarity += query[i]! * vector[i]!;
      return similarity;
    });
  }

  async searchByWords(terms: string[], limit: number): Promise<ChunkHit[]> {
    const chunks = this.#readyFiles().flatMap((file) => file.chunks);
    // Rare terms count for more.
    const weights = terms.map((term) => {
      const matches = chunks.filter(({ chunk }) => chunk.searchText.includes(term)).length;
      return { term, weight: Math.log(1 + chunks.length / (matches + 0.5)) };
    });
    return this.#rank(limit, ({ chunk }) => {
      const present = weights.filter(({ term }) => chunk.searchText.includes(term));
      if (present.length === 0) return -Infinity;
      const words = splitWords(chunk.searchText);
      return present.reduce((score, { term, weight }) => score + weight * scoreTerm(term, words), 0);
    });
  }

  async close(): Promise<void> {
    this.#files.clear();
  }

  #find(matches: (record: FileRecord) => boolean): FileRecord | null {
    for (const { record } of this.#files.values()) if (matches(record)) return structuredClone(record);
    return null;
  }

  #readyFiles(): StoredFile[] {
    return [...this.#files.values()].filter((file) => file.record.status === 'ready');
  }

  #rank(limit: number, score: (chunk: StoredChunk) => number): ChunkHit[] {
    return this.#readyFiles()
      .flatMap((file) => file.chunks.map((stored) => ({ stored, file, score: score(stored) })))
      .filter((hit) => hit.score !== -Infinity)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ stored, file }) => ({ chunk: structuredClone(stored.chunk), fileName: file.record.name }));
  }
}

/** More matches score higher, but with smaller and smaller steps. */
function scoreTerm(term: string, words: string[]): number {
  const exact = words.filter((word) => word === term).length;
  if (exact > 0) return exact / (exact + 1);
  const partial = Math.max(1, words.filter((word) => word.includes(term)).length);
  return (partial / (partial + 1)) * PARTIAL_WEIGHT;
}

function toUnitVector(values: number[]): Float32Array {
  const length = Math.hypot(...values) || 1;
  return Float32Array.from(values, (value) => value / length);
}
