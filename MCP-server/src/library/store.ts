import type { ChunkHit, FileContent, FileRecord, Section } from './types.ts';

/** What a database must provide. test/store-contract.ts checks these rules. */
export interface LibraryStore {
  createFile(file: FileRecord): Promise<void>;
  /** Does nothing if the file no longer exists. */
  updateFile(id: string, changes: Partial<Omit<FileRecord, 'id'>>): Promise<void>;
  getFile(id: string): Promise<FileRecord | null>;
  findBySourcePath(path: string): Promise<FileRecord | null>;
  /** The oldest match. Skips files with origin 'saved_text'. */
  findByHash(sha256: string): Promise<FileRecord | null>;
  /** Only files with origin 'saved_text'. Ignores upper and lower case. */
  findSavedTextByName(name: string): Promise<FileRecord | null>;
  /** Newest first. */
  listFiles(offset: number, limit: number): Promise<{ files: FileRecord[]; total: number }>;

  /**
   * Replaces the record and all of the file's content in one step.
   * Must throw if the file has been deleted.
   */
  commitContent(file: FileRecord, content: FileContent): Promise<void>;
  getSections(fileId: string): Promise<Section[]>;
  /** Removes the record, sections and chunks. Returns false if there was no such file. */
  deleteFile(id: string): Promise<boolean>;

  /** Cosine similarity, best first, from 'ready' files only. */
  searchByMeaning(embedding: number[], limit: number): Promise<ChunkHit[]>;
  /** Cleaned terms, partial matches allowed, best first, from 'ready' files only. */
  searchByWords(terms: string[], limit: number): Promise<ChunkHit[]>;

  close(): Promise<void>;
}
