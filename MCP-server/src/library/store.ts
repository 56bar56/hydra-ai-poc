import type { ChunkHit, CollectionRecord, FileContent, FileRecord, Section } from './types.ts';

/** What a database must provide. test/store-contract.ts checks these rules. */
export interface LibraryStore {
  /**
   * Resolves when the library can be changed, and throws LIBRARY_UNAVAILABLE if that takes too long.
   * Called before the checks that a change depends on. Changes themselves never wait: after a lost
   * connection they fail, because another server may have made those checks out of date.
   */
  whenWritable(): Promise<void>;
  createFile(file: FileRecord): Promise<void>;
  /**
   * Does nothing if the file no longer exists. Another `sha256` means other content, so in the same step it
   * removes the saved progress.
   */
  updateFile(id: string, changes: Partial<Omit<FileRecord, 'id'>>): Promise<void>;
  getFile(id: string): Promise<FileRecord | null>;
  findBySourcePath(path: string): Promise<FileRecord | null>;
  /** The oldest match. Skips files with origin 'saved_text'. */
  findByHash(sha256: string): Promise<FileRecord | null>;
  /** Only files with origin 'saved_text'. Ignores upper and lower case. */
  findSavedTextByName(name: string): Promise<FileRecord | null>;
  /** Newest first. With `fileIds`, only those files are listed and counted. */
  listFiles(
    offset: number,
    limit: number,
    fileIds?: string[],
  ): Promise<{ files: FileRecord[]; total: number }>;

  /**
   * Replaces the record and all of the file's content in one step.
   * Must throw if the file has been deleted.
   */
  commitContent(file: FileRecord, content: FileContent): Promise<void>;

  // Indexing saves its vectors as they are made, so it can continue after a restart. Until commitContent
  // they are not content: no search or read finds them. commitContent and deleteFile also remove them.
  /**
   * Saves the vectors of the chunks from position `start`. `key` stands for exactly what is being indexed,
   * so this removes progress that was saved with another key. Does nothing if the file no longer exists.
   */
  saveProgress(fileId: string, key: string, start: number, embeddings: number[][]): Promise<void>;
  /** The vectors saved with this key, from position 0 up to the first one that is missing. */
  getProgress(fileId: string, key: string): Promise<number[][]>;

  getSections(fileId: string): Promise<Section[]>;
  /** Removes the record, sections and chunks, and takes the file out of its collections. Returns false if there was no such file. */
  deleteFile(id: string): Promise<boolean>;

  /** Oldest first. */
  listCollections(): Promise<CollectionRecord[]>;
  createCollection(collection: CollectionRecord): Promise<void>;
  /** Does nothing if the collection no longer exists. */
  updateCollection(
    id: string,
    changes: Partial<Pick<CollectionRecord, 'name' | 'description'>>,
  ): Promise<void>;
  /** Keeps the files. Returns false if there was no such collection. */
  deleteCollection(id: string): Promise<boolean>;
  /** Puts the file in exactly these collections, in one step. */
  setFileCollections(fileId: string, collectionIds: string[]): Promise<void>;

  // With `fileIds`, both searches look only in those files. An empty list finds nothing.
  /** Cosine similarity, best first, from 'ready' files only. */
  searchByMeaning(embedding: number[], limit: number, fileIds?: string[]): Promise<ChunkHit[]>;
  /** Cleaned terms, partial matches allowed, best first, from 'ready' files only. */
  searchByWords(terms: string[], limit: number, fileIds?: string[]): Promise<ChunkHit[]>;

  close(): Promise<void>;
}
