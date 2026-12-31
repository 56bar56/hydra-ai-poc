import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import {
  access,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises';
import { splitIntoChunks, type TextChunk } from './chunker.ts';
import { cleanText, queryTerms, toSearchText } from './clean-text.ts';
import { flattenTables } from './tables.ts';
import type { Embedder } from './embedder.ts';
import { ConfigError, describeError, LibraryError } from './errors.ts';
import { extractFile } from './extract/index.ts';
import { mergeOcr } from './extract/ocr-merge.ts';
import { checkFirstBytes, fileTypeOf } from './file-types.ts';
import { INCOMING, removeLeftovers } from './leftovers.ts';
import { getPage, type TextPage } from './paging.ts';
import { copyAllowedFile, resolveAllowedPath, tooLarge } from './path-guard.ts';
import type { OcrService } from '../ocr/service.ts';
import type { OcrResult } from '../ocr/types.ts';
import { parseOcrImageInput, type OcrImageInput } from './ocr-image.ts';
import type { LibraryStore } from './store.ts';
import { TurnQueue } from './turn-queue.ts';
import type {
  Chunk,
  ChunkHit,
  CollectionRecord,
  FileRecord,
  FileType,
  Location,
  Progress,
  Section,
} from './types.ts';

export const MAX_SAVED_TEXT_BYTES = 1024 * 1024;
export const MAX_SEARCH_RESULTS = 20;
const MAX_NAME_LENGTH = 200;
/** How many results each of the two searches gives. */
export const CANDIDATES = 40;
const LIST_BATCH = 200;
const RRF_K = 60;
const EMBED_BATCH = 16;
/** Two, so a short file does not wait while a long one is read. */
const PARALLEL_READS = 2;
/** Files that were read wait in memory for the embedding model. Above this, no new file is read. */
const MAX_WAITING_CHARS = 32 * 1024 * 1024;
/** How often indexing checks whether a lost library is back. */
const STORE_RETRY_MS = 500;
/** After a restart of the computer, the embedding model may start later than this server. */
const MODEL_WAIT_MS = 5 * 60_000;
const MODEL_RETRY_MS = 1000;
/** The score of a result that is first in both lists. */
export const MAX_SCORE = 2 / (RRF_K + 1);

export type AddOutcome = 'added' | 'updated' | 'already_exists';
export interface AddResult {
  outcome: AddOutcome;
  file: FileRecord;
}

export interface SearchHit {
  fileId: string;
  fileName: string;
  location: Location;
  text: string;
  score: number;
}

export interface LibraryOptions {
  store: LibraryStore;
  embedder: Embedder;
  /** Folder for our own copies of files. */
  filesDir: string;
  allowedFolders: string[];
  codeExtensions: string[];
  maxFileBytes: number;
  ocr: OcrService;
  logError: (message: string, error: unknown) => void;
}

type ProgressListener = (progress: Progress) => void;

/** One file being indexed. */
interface Job {
  file: FileRecord;
  done: Promise<FileRecord>;
  stop: AbortController;
  listeners: Set<ProgressListener>;
  /** Runs a step alone: either the job saves something, or a change to its document does. */
  inTurn: Turns;
}

/** The file library. It knows nothing about HTTP or MCP. */
export class Library {
  readonly #options: LibraryOptions;
  readonly #store: LibraryStore;
  readonly #jobs = new Map<string, Job>();
  #waitingChars = 0;
  readonly #reading = new TurnQueue(PARALLEL_READS, () => this.#waitingChars < MAX_WAITING_CHARS);
  /** The embedding model is the slow part. It gets one batch at a time, and files take turns. */
  readonly #embedding = new TurnQueue(1);
  #lastOrder = 0;
  /** Changes to the list of files happen one at a time, so two equal files cannot both be added. */
  #lock: Promise<unknown> = Promise.resolve();

  constructor(options: LibraryOptions) {
    this.#options = options;
    this.#store = options.store;
  }

  /** Where new files wait before they are checked and added. */
  get incomingDir(): string {
    return join(this.#options.filesDir, INCOMING);
  }

  /** Prepares the library, and finishes what the last run did not. Returns before indexing is done. */
  async open(): Promise<void> {
    await this.#prepareFolder();
    await this.#exclusive(async () => {
      const files = await this.#allFiles();
      await removeLeftovers(this.#options.filesDir, files).catch((error: unknown) => {
        this.#options.logError('Some leftover copies could not be removed', error);
      });
      for (const file of files) await this.#recover(file);
    });
  }

  async #prepareFolder(): Promise<void> {
    const { filesDir } = this.#options;
    try {
      await mkdir(this.incomingDir, { recursive: true });
      for (const folder of [filesDir, this.incomingDir]) await access(folder, constants.W_OK);
    } catch (error) {
      throw new ConfigError(
        `Cannot save files in "${filesDir}": ${(error as Error).message}
Set "filesFolder" in library.config.json to a folder that this server may write to.`,
        { cause: error },
      );
    }
  }

  /** Continues with a file that was being indexed or replaced when the server stopped. */
  async #recover(file: FileRecord): Promise<void> {
    if (file.replacement?.status === 'processing') {
      await this.#store.updateFile(file.id, { replacement: null }); // the old version stays in use
    }
    if (file.status !== 'processing') return;
    const copy = this.#copyPath(file);
    const isIntact = (await hashFile(copy).catch(() => null)) === file.sha256;
    if (isIntact) {
      const again = { ...newRecord(file), progress: file.progress };
      await this.#start(again, copy, { modelDeadline: Date.now() + MODEL_WAIT_MS });
      return;
    }
    const error = new LibraryError(
      'ORIGINAL_MISSING',
      `The server stopped before "${file.name}" was indexed, and the library's copy of it is missing or damaged. Add it again.`,
    );
    await this.#store.updateFile(file.id, failure(error));
  }

  /** Stops all indexing. */
  async close(): Promise<void> {
    const jobs = [...this.#jobs.values()];
    for (const job of jobs)
      job.stop.abort(new LibraryError('INTERNAL_ERROR', 'The server is shutting down.'));
    await Promise.allSettled(jobs.map((job) => job.done));
    await this.#store.close();
  }

  /** Checks an extension before the content arrives. */
  checkType(name: string): void {
    fileTypeOf(name, this.#options.codeExtensions);
  }

  isType(name: string, types: FileType[]): boolean {
    try {
      return types.includes(fileTypeOf(name, this.#options.codeExtensions));
    } catch {
      return false;
    }
  }

  /** Reads text from one image without adding it to the library. */
  async ocrImage(input: OcrImageInput): Promise<OcrResult> {
    const parsed = parseOcrImageInput(input, this.#options.ocr.config.maxImageBytes);
    if (parsed.kind === 'inline') {
      return this.#options.ocr.recognizeEncoded(parsed.data, {
        languages: parsed.languages,
        enforceMinSide: false,
      });
    }

    const real = await resolveAllowedPath(parsed.path, this.#options.allowedFolders);
    const dir = join(this.#options.filesDir, 'ocr-input');
    await mkdir(dir, { recursive: true });
    const temp = join(dir, randomUUID());
    try {
      await copyAllowedFile(real, temp, this.#options.ocr.config.maxImageBytes);
      const data = await readFile(temp);
      return await this.#options.ocr.recognizeEncoded(data, {
        languages: parsed.languages,
        enforceMinSide: false,
      });
    } finally {
      await rm(temp, { force: true });
    }
  }

  async listFiles(
    page: number,
    pageSize: number,
    fileIds?: string[],
  ): Promise<{ files: FileRecord[]; total: number }> {
    return this.#store.listFiles((page - 1) * pageSize, pageSize, fileIds);
  }

  async getFile(id: string): Promise<FileRecord> {
    const file = await this.#store.getFile(id);
    if (file) return file;
    throw new LibraryError('FILE_NOT_FOUND', `No file has the ID "${id}". List the files to see valid IDs.`);
  }

  async readFile(id: string, page: number): Promise<{ file: FileRecord; page: TextPage }> {
    const { file, sections } = await this.readSections(id);
    return { file, page: getPage(sections, page) };
  }

  /** The full text of a file, in order. */
  async readSections(id: string): Promise<{ file: FileRecord; sections: Section[] }> {
    const file = await this.getFile(id);
    if (file.status === 'processing') {
      throw new LibraryError(
        'FILE_NOT_READY',
        `"${file.name}" is still being indexed. Try again in a few seconds.`,
      );
    }
    if (file.status === 'failed') {
      throw new LibraryError('FILE_NOT_READY', `"${file.name}" could not be indexed: ${file.error?.message}`);
    }
    return { file, sections: await this.#store.getSections(id) };
  }

  /** Our copy of the original file, exactly as it was added. */
  async getCopy(id: string): Promise<{ file: FileRecord; path: string }> {
    const file = await this.getFile(id);
    if (await this.#hasCopy(file)) return { file, path: this.#copyPath(file) };
    throw new LibraryError(
      'ORIGINAL_MISSING',
      `The original of "${file.name}" is no longer available. Delete it from the library and add it again.`,
    );
  }

  /** Space used by the library, and space still free on its disk. */
  async getStorage(): Promise<{ usedBytes: number; freeBytes: number }> {
    const usedBytes = (await this.#allFiles()).reduce((sum, file) => sum + file.sizeBytes, 0);
    const disk = await statfs(this.#options.filesDir);
    return { usedBytes, freeBytes: disk.bavail * disk.bsize };
  }

  /** Oldest first. */
  async #allFiles(): Promise<FileRecord[]> {
    const files: FileRecord[] = [];
    for (let page = 1, total = 1; files.length < total; page++) {
      const list = await this.listFiles(page, LIST_BATCH);
      if (list.files.length === 0) break;
      files.push(...list.files);
      total = list.total;
    }
    return files.reverse();
  }

  /** Indexes a failed file again, from our copy. Returns before it is done. */
  async retry(id: string): Promise<FileRecord> {
    return this.#exclusive(async () => {
      const failed = await this.getFile(id);
      if (!(await this.#needsRestart(failed))) {
        throw new LibraryError(
          'NOT_FAILED',
          `"${failed.name}" has not failed, so there is nothing to retry.`,
        );
      }
      const { path } = await this.getCopy(id);
      const file = newRecord(failed);
      await this.#start(file, path);
      return file;
    });
  }

  /** Adds a file from disk and waits until it is indexed. */
  async addPath(path: string, onProgress?: ProgressListener): Promise<AddResult> {
    const { allowedFolders, codeExtensions, maxFileBytes } = this.#options;
    const sourcePath = await resolveAllowedPath(path, allowedFolders);
    const name = basename(sourcePath);
    const type = fileTypeOf(name, codeExtensions);
    const incoming = join(this.incomingDir, randomUUID());
    await copyAllowedFile(sourcePath, incoming, maxFileBytes);
    const { outcome, file, job } = await this.#addIncoming(
      incoming,
      { name, type, origin: 'path', sourcePath },
      onProgress,
    );
    return { outcome, file: job ? await follow(job, onProgress) : file };
  }

  /** Adds an uploaded file and returns before it is indexed. The file at `incoming` is moved or removed. */
  async addUpload(incoming: string, originalName: string): Promise<AddResult> {
    try {
      const name = cleanFileName(originalName);
      const type = fileTypeOf(name, this.#options.codeExtensions);
      const { outcome, file } = await this.#addIncoming(incoming, {
        name,
        type,
        origin: 'upload',
        sourcePath: null,
      });
      return { outcome, file };
    } finally {
      await rm(incoming, { force: true });
    }
  }

  /** Replaces a file with an upload, under the same ID. Returns before the new version is ready. */
  async replaceUpload(id: string, incoming: string, originalName: string): Promise<FileRecord> {
    try {
      const name = cleanFileName(originalName);
      const type = fileTypeOf(name, this.#options.codeExtensions);
      checkFirstBytes(type, await readStart(incoming));
      const sha256 = await hashFile(incoming);
      const sizeBytes = (await stat(incoming)).size;

      return await this.#exclusive(async () => {
        const current = await this.getFile(id);
        if (current.status === 'ready' && current.sha256 === sha256) {
          throw new LibraryError('SAME_CONTENT', `This file is identical to "${current.name}".`);
        }
        const { createdAt } = current;
        const source = { id, name, type, origin: 'upload' as const, sourcePath: null, createdAt };
        await this.#start(newRecord({ ...source, sizeBytes, sha256 }), incoming);
        return this.getFile(id);
      });
    } finally {
      await rm(incoming, { force: true });
    }
  }

  /** Stops a new version that is being indexed, or forgets one that failed. */
  async cancelReplacement(id: string): Promise<void> {
    await this.#exclusive(async () => {
      if ((await this.getFile(id)).status !== 'ready') return; // there is no older version to go back to
      await this.#cancelNewVersion(id, 'The new version was cancelled.');
    });
  }

  async listCollections(): Promise<CollectionRecord[]> {
    return this.#store.listCollections();
  }

  async createCollection(details: { name: string; description: string }): Promise<CollectionRecord> {
    return this.#exclusive(async () => {
      await this.#checkCollectionName(details.name);
      const collection = {
        id: randomUUID(),
        ...details,
        fileIds: [],
        createdAt: new Date().toISOString(),
      };
      await this.#store.createCollection(collection);
      return collection;
    });
  }

  async updateCollection(
    id: string,
    changes: { name?: string | undefined; description?: string | undefined },
  ): Promise<CollectionRecord> {
    return this.#exclusive(async () => {
      const collection = await this.#getCollection(id);
      const { name = collection.name, description = collection.description } = changes;
      await this.#checkCollectionName(name, id);
      await this.#store.updateCollection(id, { name, description });
      return { ...collection, name, description };
    });
  }

  /** Its files stay in the library. */
  async deleteCollection(id: string): Promise<void> {
    await this.#exclusive(async () => {
      await this.#getCollection(id);
      await this.#store.deleteCollection(id);
    });
  }

  /** Puts a file in exactly these collections. Changes nothing if one of them does not exist. */
  async setFileCollections(fileId: string, collectionIds: string[]): Promise<void> {
    await this.#exclusive(async () => {
      await this.getFile(fileId);
      for (const id of collectionIds) await this.#getCollection(id);
      await this.#store.setFileCollections(fileId, collectionIds);
    });
  }

  async #getCollection(id: string): Promise<CollectionRecord> {
    const collection = (await this.#store.listCollections()).find((item) => item.id === id);
    if (collection) return collection;
    throw new LibraryError('COLLECTION_NOT_FOUND', `No collection has the ID "${id}".`);
  }

  async #checkCollectionName(name: string, ownId?: string): Promise<void> {
    const wanted = name.toLowerCase();
    const collections = await this.#store.listCollections();
    if (collections.some((item) => item.id !== ownId && item.name.toLowerCase() === wanted)) {
      throw new LibraryError('COLLECTION_EXISTS', `There is already a collection named "${name}".`);
    }
  }

  /** Saves text as a file and waits until it is indexed. */
  async saveText(
    name: string,
    text: string,
    overwrite: boolean,
    onProgress?: ProgressListener,
  ): Promise<AddResult> {
    const extension = extname(name).toLowerCase();
    if (name !== cleanFileName(name) || (extension !== '.md' && extension !== '.txt')) {
      throw new LibraryError(
        'INVALID_INPUT',
        'The name must end in .md or .txt and have no folders or special characters, for example "meeting notes.md".',
      );
    }
    const data = Buffer.from(text, 'utf8');
    if (data.length > MAX_SAVED_TEXT_BYTES) throw tooLarge(MAX_SAVED_TEXT_BYTES);
    if (text.trim() === '') throw new LibraryError('INVALID_INPUT', 'The text is empty.');

    const incoming = join(this.incomingDir, randomUUID());
    await writeFile(incoming, data);
    try {
      const { outcome, job } = await this.#exclusive(async () => {
        const existing = await this.#store.findSavedTextByName(name);
        // Without content there is nothing to protect, so saving again is a retry.
        if (existing && !overwrite && !(await this.#needsRestart(existing))) {
          throw new LibraryError(
            'NAME_EXISTS',
            `A saved text named "${existing.name}" already exists. Choose another name, or set overwrite to true to replace it.`,
          );
        }
        const file = newRecord({
          id: existing?.id,
          name,
          type: extension === '.md' ? 'markdown' : 'text',
          origin: 'saved_text',
          sourcePath: null,
          sizeBytes: data.length,
          sha256: createHash('sha256').update(data).digest('hex'),
          createdAt: existing?.createdAt,
        });
        return {
          outcome: existing ? ('updated' as const) : ('added' as const),
          job: await this.#start(file, incoming, { onProgress }),
        };
      });
      return { outcome, file: await follow(job, onProgress) };
    } finally {
      await rm(incoming, { force: true });
    }
  }

  async deleteFile(id: string): Promise<FileRecord> {
    return this.#exclusive(async () => {
      const file = await this.getFile(id);
      await this.#store.deleteFile(id);
      await this.#stopJob(id, `"${file.name}" was deleted while it was being indexed.`);
      await rm(join(this.#options.filesDir, id), { recursive: true, force: true });
      return file;
    });
  }

  /** Searches by meaning and by words, and combines both. With `fileIds`, only in those files. */
  async search(query: string, limit: number, fileIds?: string[]): Promise<SearchHit[]> {
    const cleaned = cleanText(query);
    if (cleaned === '')
      throw new LibraryError('INVALID_INPUT', 'The query is empty. Write what to search for.');
    if ((await this.#store.listFiles(0, 1, fileIds)).total === 0) return [];

    const [embedding] = await this.#options.embedder.embed([cleaned]);
    const [byMeaning, byWords] = await Promise.all([
      this.#store.searchByMeaning(embedding!, CANDIDATES, fileIds),
      this.#store.searchByWords(queryTerms(query), CANDIDATES, fileIds),
    ]);
    return combine([byMeaning, byWords]).slice(0, limit);
  }

  /** Decides whether a file is new, changed or already here. */
  async #addIncoming(
    incoming: string,
    source: Pick<FileRecord, 'name' | 'type' | 'origin' | 'sourcePath'>,
    onProgress?: ProgressListener,
  ): Promise<AddResult & { job?: Job }> {
    try {
      checkFirstBytes(source.type, await readStart(incoming));
      const sha256 = await hashFile(incoming);
      const sizeBytes = (await stat(incoming)).size;

      return await this.#exclusive(async () => {
        const samePath = source.sourcePath && (await this.#store.findBySourcePath(source.sourcePath));
        if (samePath) {
          const job = this.#jobs.get(samePath.id);
          // A job may already be replacing this file with the same new content.
          if (job?.file.sha256 === sha256) return { outcome: 'already_exists', file: samePath, job };
          if (samePath.sha256 !== sha256 || (await this.#needsRestart(samePath))) {
            const file = newRecord({
              ...source,
              id: samePath.id,
              createdAt: samePath.createdAt,
              sizeBytes,
              sha256,
            });
            const started = await this.#start(file, incoming, { onProgress });
            return { outcome: 'updated', file: (await this.#store.getFile(file.id))!, job: started };
          }
          if (samePath.replacement) {
            await this.#cancelNewVersion(samePath.id, 'The original file was changed back.');
          }
          return { outcome: 'already_exists', file: { ...samePath, replacement: null } };
        }

        const sameContent = await this.#store.findByHash(sha256);
        if (sameContent && (await this.#needsRestart(sameContent))) {
          const { id, name, type, origin, sourcePath, createdAt } = sameContent;
          const file = newRecord({ id, name, type, origin, sourcePath, createdAt, sizeBytes, sha256 });
          return { outcome: 'updated', file, job: await this.#start(file, incoming, { onProgress }) };
        }
        if (sameContent) {
          return { outcome: 'already_exists', file: sameContent, job: this.#jobs.get(sameContent.id) };
        }
        const file = newRecord({ ...source, sizeBytes, sha256 });
        return { outcome: 'added', file, job: await this.#start(file, incoming, { onProgress }) };
      });
    } finally {
      await rm(incoming, { force: true });
    }
  }

  /**
   * Stores the copy and starts indexing, instead of any job that the file already has. While a ready file is
   * replaced, its old version stays in use.
   */
  async #start(
    newFile: FileRecord,
    incoming: string,
    {
      onProgress,
      modelDeadline = 0,
    }: { onProgress?: ProgressListener | undefined; modelDeadline?: number } = {},
  ): Promise<Job> {
    const copy = this.#copyPath(newFile);
    const what = newFile.origin === 'saved_text' ? 'text' : 'file';
    const file = await this.#supersede(
      newFile.id,
      `This ${what} was replaced by a newer version.`,
      async () => {
        const existing = await this.#store.getFile(newFile.id);
        await mkdir(dirname(copy), { recursive: true });
        if (incoming !== copy) await rename(incoming, copy);

        if (existing?.status === 'ready') {
          const replacement = { name: newFile.name, status: 'processing' as const, error: null };
          await this.#store.updateFile(newFile.id, { replacement });
          return { ...newFile, version: existing.version + 1 };
        }
        if (existing) await this.#store.updateFile(newFile.id, newFile);
        else await this.#store.createFile(newFile);
        return newFile;
      },
    );

    const stop = new AbortController();
    // Listen from the start. A small file can be indexed before the caller gets the job.
    const listeners = new Set<ProgressListener>(onProgress ? [onProgress] : []);
    const inTurn = takeTurns();
    const done = this.#index(file, copy, stop.signal, listeners, inTurn, modelDeadline);
    const job: Job = { file, stop, listeners, inTurn, done };
    this.#jobs.set(file.id, job);
    done
      .finally(() => {
        if (this.#jobs.get(file.id) === job) this.#jobs.delete(file.id);
      })
      .catch(() => undefined); // whoever waits for the job reports it
    return job;
  }

  async #index(
    file: FileRecord,
    copy: string,
    signal: AbortSignal,
    listeners: Set<ProgressListener>,
    inTurn: Turns,
    modelDeadline: number,
  ): Promise<FileRecord> {
    const { embedder } = this.#options;
    const order = ++this.#lastOrder;
    let chars = 0;
    /** Saves something, unless this job was stopped. Tries again while the library is lost. */
    const save = (step: () => Promise<void>) =>
      this.#whenAvailable(signal, () =>
        inTurn(async () => {
          signal.throwIfAborted();
          await step();
        }),
      );
    const isReplacement = async () => (await this.#store.getFile(file.id))?.status === 'ready';
    /** Another server may have changed the document while this one had lost the library. */
    const checkUnchanged = async () => {
      const current = await this.#store.getFile(file.id);
      if (current && !isWaitingFor(current, file)) throw new SupersededError(file.name);
    };
    try {
      const report = async (stage: Progress['stage'], percent: number) => {
        signal.throwIfAborted();
        // After a restart, the first steps are done again. The user must not see that as going back.
        const progress = { stage, percent: Math.max(percent, file.progress?.percent ?? 0) };
        await save(async () => {
          await checkUnchanged();
          if (!(await isReplacement())) await this.#store.updateFile(file.id, { progress });
        });
        for (const listener of listeners) listener(progress);
      };

      const { sections: extracted, warnings } = await this.#reading.run(
        { order, size: file.sizeBytes },
        signal,
        async () => {
          await report('extracting', 1);
          const workDir = join(this.#options.filesDir, 'work', randomUUID());
          await mkdir(workDir, { recursive: true });
          try {
            const extraction = await extractFile(copy, file.type, signal, {
              workDir,
              ocrEnabled: this.#options.ocr.config.enabled,
              maxImages: this.#options.ocr.config.maxImagesPerDocument,
              maxImageBytes: this.#options.ocr.config.maxImageBytes,
              maxImagePixels: this.#options.ocr.config.maxImagePixels,
              minImageSide: this.#options.ocr.config.minImageSide,
              pdfRenderScale: this.#options.ocr.config.pdfRenderScale,
            });
            const totalImages = extraction.blocks.filter((block) => block.kind === 'image').length;
            if (totalImages > 0) await report('extracting', 2);
            const merged = await mergeOcr(extraction, {
              ocr: this.#options.ocr,
              signal,
              onProgress: async (done, total) => {
                if (total === 0 || done === 0) return;
                await report('extracting', 2 + Math.floor((done / total) * 17));
              },
            });
            if (!merged.sections.some((section) => section.text.trim() !== '')) {
              throw noTextError(file.type, this.#options.ocr.config.enabled);
            }
            chars = merged.sections.reduce((sum, { text }) => sum + text.length, 0);
            this.#waitingChars += chars;
            return merged;
          } finally {
            await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
            // Other reads may use the folder at the same time, so it goes only once it is empty.
            await rmdir(join(this.#options.filesDir, 'work')).catch(() => undefined);
          }
        },
      );
      await report('chunking', 20);
      const pieces = splitIntoChunks(extracted);
      const sections: Section[] = extracted.map(({ text, location }) => ({ text, location }));

      const textsOf = (batch: TextChunk[]) =>
        batch.map(({ location, text }) =>
          cleanText([file.name, headingsOf(location), flattenTables(text)].join('\n')),
        );
      const key = await progressKey(embedder.model, pieces, textsOf);
      let saved: number[][] = [];
      await save(async () => {
        saved = await this.#store.getProgress(file.id, key);
      });

      const chunks: Chunk[] = [];
      for (let start = 0; start < pieces.length; start += EMBED_BATCH) {
        const batch = pieces.slice(start, start + EMBED_BATCH);
        let vectors = saved.slice(start, start + EMBED_BATCH);
        if (vectors.length === batch.length) {
          await nextTurn(); // a long document must not keep other calls waiting
        } else {
          vectors = await untilModelAnswers(modelDeadline, signal, () =>
            this.#embedding.run({ order, size: pieces.length - start }, signal, async () => {
              await report('embedding', 25 + Math.floor((start / pieces.length) * 74));
              const made = await embedder.embed(textsOf(batch), signal);
              // Saved during the turn, because a job has to ask for its next turn right after this one.
              await save(async () => {
                await checkUnchanged();
                // An unfinished new version is dropped when the server stops, so its progress is of no use.
                if (!(await isReplacement())) await this.#store.saveProgress(file.id, key, start, made);
              });
              return made;
            }),
          );
        }
        for (const [index, piece] of batch.entries()) {
          chunks.push({
            id: randomUUID(),
            fileId: file.id,
            position: start + index,
            text: piece.text,
            searchText: toSearchText(flattenTables(piece.text)),
            location: piece.location,
            embedding: vectors[index]!,
          });
        }
      }

      signal.throwIfAborted();
      const ready: FileRecord = {
        ...file,
        status: 'ready',
        progress: null,
        warnings,
        updatedAt: new Date().toISOString(),
      };
      await save(async () => {
        await checkUnchanged();
        await this.#store.commitContent(ready, { sections, chunks, embeddingModel: embedder.model });
        await this.#removeOtherCopies(copy);
      });
      return ready;
    } catch (error) {
      const reason = signal.aborted ? signal.reason : error;
      const isStopped = signal.aborted || error instanceof SupersededError;
      // Whoever stopped this job may need its copy, and removes the copies that are of no use.
      if (!signal.aborted) await save(() => this.#removeUnusedCopies(file.id));
      if (!(reason instanceof LibraryError) || reason.cause) {
        this.#options.logError(`Indexing file ${file.id} failed`, reason);
      }
      if (!isStopped) {
        await save(async () => {
          const changes = (await isReplacement())
            ? { replacement: { name: file.name, status: 'failed' as const, error: describeError(reason) } }
            : failure(reason);
          await this.#store.updateFile(file.id, changes);
        });
      }
      throw reason;
    } finally {
      this.#waitingChars -= chars;
      this.#reading.wake();
    }
  }

  /** Repeats a step of indexing while the library is lost, so the file does not fail because of it. */
  async #whenAvailable(signal: AbortSignal, step: () => Promise<void>): Promise<void> {
    for (;;) {
      try {
        await this.#store.whenWritable();
        return await step();
      } catch (error) {
        const isLost = error instanceof LibraryError && error.code === 'LIBRARY_UNAVAILABLE';
        if (!isLost || signal.aborted) throw error;
      }
      await sleep(STORE_RETRY_MS, undefined, { signal }).catch(() => {
        throw signal.reason;
      });
    }
  }

  /** Each version has its own copy, named after its content. */
  #copyPath(file: FileRecord): string {
    return join(this.#options.filesDir, file.id, file.sha256);
  }

  async #hasCopy(file: FileRecord): Promise<boolean> {
    try {
      await access(this.#copyPath(file));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  async #removeOtherCopies(keep: string): Promise<void> {
    const folder = dirname(keep);
    for (const name of await readdir(folder)) {
      if (join(folder, name) !== keep) await rm(join(folder, name), { force: true });
    }
  }

  /** Keeps the copy of a failed file too, so it can be retried. */
  async #removeUnusedCopies(id: string): Promise<void> {
    const file = await this.#store.getFile(id);
    if (file) await this.#removeOtherCopies(this.#copyPath(file));
    else await rm(join(this.#options.filesDir, id), { recursive: true, force: true });
  }

  /** Whether a file has no content, and nothing is indexing it. */
  async #needsRestart(file: FileRecord): Promise<boolean> {
    if (file.status !== 'processing') return file.status === 'failed';
    if (this.#jobs.has(file.id)) return false;
    // Its job may have ended after the file was read. Otherwise the connection broke before the job started.
    return (await this.#store.getFile(file.id))?.status !== 'ready';
  }

  /**
   * Makes a change that a file's job is then no longer needed for. The job waits for it, and stops only when
   * it worked. Otherwise a change that fails would leave a file that nothing is indexing.
   */
  async #supersede<T>(id: string, message: string, change: () => Promise<T>): Promise<T> {
    const job = this.#jobs.get(id);
    if (!job) return change();
    const result = await job.inTurn(async () => {
      const changed = await change();
      job.stop.abort(new LibraryError('FILE_NOT_FOUND', message));
      return changed;
    });
    await job.done.catch(() => undefined);
    return result;
  }

  /** Keeps the version of a ready file that is in use. */
  async #cancelNewVersion(id: string, message: string): Promise<void> {
    await this.#supersede(id, message, () => this.#store.updateFile(id, { replacement: null }));
    // It is cancelled, even when this fails. The next start removes copies that are left.
    await this.#removeUnusedCopies(id).catch((error: unknown) => {
      this.#options.logError('Some leftover copies could not be removed', error);
    });
  }

  async #stopJob(id: string, message: string): Promise<void> {
    const job = this.#jobs.get(id);
    if (!job) return;
    job.stop.abort(new LibraryError('FILE_NOT_FOUND', message));
    await job.done.catch(() => undefined);
  }

  /** Checks and changes the list of files, when nothing else does. */
  async #exclusive<T>(action: () => Promise<T>): Promise<T> {
    const result = this.#lock.then(async () => {
      await this.#store.whenWritable();
      return action();
    });
    this.#lock = result.catch(() => undefined);
    return result;
  }
}

/** Changes when the texts that are embedded, how they are split or the model change. */
async function progressKey(
  model: string,
  pieces: TextChunk[],
  textsOf: (batch: TextChunk[]) => string[],
): Promise<string> {
  const hash = createHash('sha256').update(JSON.stringify(model));
  for (let start = 0; start < pieces.length; start += EMBED_BATCH) {
    hash.update(JSON.stringify(textsOf(pieces.slice(start, start + EMBED_BATCH))));
    await nextTurn(); // a long document must not keep other calls waiting
  }
  return hash.digest('hex');
}

type Turns = <T>(step: () => Promise<T>) => Promise<T>;

/** Runs steps one at a time, in the order they were asked for. */
function takeTurns(): Turns {
  let last: Promise<unknown> = Promise.resolve();
  return (step) => {
    const result = last.then(step);
    last = result.catch(() => undefined);
    return result;
  };
}

/** Ends a job whose document was changed by another server. Not a failure of the document. */
class SupersededError extends LibraryError {
  constructor(name: string) {
    super(
      'FILE_NOT_FOUND',
      `"${name}" was changed by another server while it was being indexed. List the files to see its current state.`,
    );
  }
}

/** Whether the stored document still expects the result of indexing `file`. */
function isWaitingFor(current: FileRecord, file: FileRecord): boolean {
  if (current.status !== 'ready') return current.status === 'processing' && current.sha256 === file.sha256;
  // The connection can break just after the result was saved. Saving it again changes nothing.
  if (current.version === file.version && current.sha256 === file.sha256) return true;
  return current.replacement?.status === 'processing' && current.version === file.version - 1;
}

/** Repeats a step until the embedding model is available, or the deadline has passed. */
async function untilModelAnswers<T>(
  deadline: number,
  signal: AbortSignal,
  step: () => Promise<T>,
): Promise<T> {
  for (;;) {
    try {
      return await step();
    } catch (error) {
      const isUnavailable = error instanceof LibraryError && error.code === 'EMBEDDING_UNAVAILABLE';
      if (!isUnavailable || signal.aborted || Date.now() >= deadline) throw error;
    }
    await sleep(MODEL_RETRY_MS, undefined, { signal }).catch(() => {
      throw signal.reason;
    });
  }
}

async function follow(job: Job, onProgress?: ProgressListener): Promise<FileRecord> {
  if (onProgress) job.listeners.add(onProgress);
  try {
    return await job.done;
  } finally {
    if (onProgress) job.listeners.delete(onProgress);
  }
}

/** Reciprocal Rank Fusion: a chunk scores higher the nearer it is to the top of each list. */
function combine(lists: ChunkHit[][]): SearchHit[] {
  const hits = new Map<string, SearchHit>();
  for (const list of lists) {
    for (const [rank, { chunk, fileName }] of list.entries()) {
      const hit = hits.get(chunk.id) ?? {
        fileId: chunk.fileId,
        fileName,
        location: chunk.location,
        text: chunk.text,
        score: 0,
      };
      hit.score += 1 / (RRF_K + rank + 1);
      hits.set(chunk.id, hit);
    }
  }
  return [...hits.values()].sort((a, b) => b.score - a.score);
}

function noTextError(type: FileType, ocrEnabled: boolean): LibraryError {
  if (type === 'pdf') {
    return new LibraryError(
      'NO_TEXT_FOUND',
      ocrEnabled
        ? 'No text was found in this PDF, including its scanned pages. The scan may be blank or unclear.'
        : 'No text was found in this PDF. It may be scanned pages, and OCR is turned off in the config.',
    );
  }
  return new LibraryError('NO_TEXT_FOUND', 'No text was found in this file.');
}

function newRecord(
  source: Pick<FileRecord, 'name' | 'type' | 'origin' | 'sourcePath' | 'sizeBytes' | 'sha256'> & {
    id?: string;
    createdAt?: string;
    versionCreatedAt?: string;
  },
): FileRecord {
  const { name, type, origin, sourcePath, sizeBytes, sha256 } = source;
  const now = new Date().toISOString();
  return {
    name,
    type,
    origin,
    sourcePath,
    sizeBytes,
    sha256,
    id: source.id ?? randomUUID(),
    status: 'processing',
    progress: { stage: 'extracting', percent: 0 },
    error: null,
    warnings: [],
    version: 1, // #start raises it when a ready file is replaced
    versionCreatedAt: source.versionCreatedAt ?? now, // a retry is not a new version
    replacement: null,
    createdAt: source.createdAt ?? now,
    updatedAt: now,
  };
}

/** What changes in a file that could not be indexed. */
function failure(reason: unknown) {
  return {
    status: 'failed' as const,
    progress: null,
    error: describeError(reason),
    updatedAt: new Date().toISOString(),
  };
}

function headingsOf(location: Location): string {
  if (location.kind === 'section') return location.headings.join(' > ');
  if (location.kind === 'lines') return location.headings?.join(' > ') ?? '';
  return location.kind === 'sheet' ? location.sheet : '';
}

/** Keeps only the last part of a path and drops characters that Windows does not allow in names. */
function cleanFileName(name: string): string {
  const last = name.split(/[\\/]/).at(-1)!;
  // eslint-disable-next-line no-control-regex
  const cleaned = last.replace(/[\u0000-\u001F\u007F<>:"|?*]/g, '').trim();
  if (cleaned === '' || cleaned.length > MAX_NAME_LENGTH) {
    throw new LibraryError('INVALID_INPUT', `The file name must have 1 to ${MAX_NAME_LENGTH} characters.`);
  }
  return cleaned;
}

async function readStart(path: string): Promise<Buffer> {
  const handle = await open(path);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4096), 0, 4096, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const data of createReadStream(path)) hash.update(data as Buffer);
  return hash.digest('hex');
}
