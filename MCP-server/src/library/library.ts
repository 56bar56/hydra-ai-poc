import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { splitIntoChunks } from './chunker.ts';
import { cleanText, queryTerms, toSearchText } from './clean-text.ts';
import type { Embedder } from './embedder.ts';
import { describeError, LibraryError } from './errors.ts';
import { extractFile } from './extract/index.ts';
import { mergeOcr } from './extract/ocr-merge.ts';
import { checkFirstBytes, fileTypeOf } from './file-types.ts';
import type { OcrService } from '../ocr/service.ts';
import type { OcrResult } from '../ocr/types.ts';
import { parseOcrImageInput, type OcrImageInput } from './ocr-image.ts';
import { getPage, type TextPage } from './paging.ts';
import { copyAllowedFile, resolveAllowedPath, tooLarge } from './path-guard.ts';
import type { LibraryStore } from './store.ts';
import type { Chunk, ChunkHit, FileRecord, FileType, Location, Progress, Section } from './types.ts';

export const MAX_SAVED_TEXT_BYTES = 1024 * 1024;
export const MAX_SEARCH_RESULTS = 20;
const MAX_NAME_LENGTH = 200;
const CANDIDATES = 40;
const LIST_BATCH = 200;
const RRF_K = 60;
const EMBED_BATCH = 16;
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
}

/** The file library. It knows nothing about HTTP or MCP. */
export class Library {
  readonly #options: LibraryOptions;
  readonly #store: LibraryStore;
  readonly #jobs = new Map<string, Job>();
  /** Files are indexed one at a time, because the embedding model is the slow part. */
  #queue: Promise<unknown> = Promise.resolve();
  /** Changes to the list of files happen one at a time, so two equal files cannot both be added. */
  #lock: Promise<unknown> = Promise.resolve();

  constructor(options: LibraryOptions) {
    this.#options = options;
    this.#store = options.store;
  }

  /** Where new files wait before they are checked and added. */
  get incomingDir(): string {
    return join(this.#options.filesDir, 'incoming');
  }

  async open(): Promise<void> {
    await mkdir(this.incomingDir, { recursive: true });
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

  async listFiles(page: number, pageSize: number): Promise<{ files: FileRecord[]; total: number }> {
    return this.#store.listFiles((page - 1) * pageSize, pageSize);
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
    return { file, path: this.#copyPath(file) };
  }

  /** Space used by the library, and space still free on its disk. */
  async getStorage(): Promise<{ usedBytes: number; freeBytes: number }> {
    let usedBytes = 0;
    for (let page = 1, seen = 0, total = 1; seen < total; page++) {
      const list = await this.listFiles(page, LIST_BATCH);
      if (list.files.length === 0) break;
      for (const file of list.files) usedBytes += file.sizeBytes;
      seen += list.files.length;
      total = list.total;
    }
    const disk = await statfs(this.#options.filesDir);
    return { usedBytes, freeBytes: disk.bavail * disk.bsize };
  }

  /** Indexes a failed file again, from our copy. Returns before it is done. */
  async retry(id: string): Promise<FileRecord> {
    return this.#exclusive(async () => {
      const failed = await this.getFile(id);
      if (failed.status !== 'failed') {
        throw new LibraryError(
          'NOT_FAILED',
          `"${failed.name}" has not failed, so there is nothing to retry.`,
        );
      }
      const file = newRecord(failed);
      await this.#start(file, this.#copyPath(failed));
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
        // A failed file has no content to protect, so saving again is a retry.
        if (existing && !overwrite && existing.status !== 'failed') {
          throw new LibraryError(
            'NAME_EXISTS',
            `A saved text named "${existing.name}" already exists. Choose another name, or set overwrite to true to replace it.`,
          );
        }
        if (existing) await this.#stopJob(existing.id, 'This text was replaced by a newer version.');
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
          job: await this.#start(file, incoming, onProgress),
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

  /** Searches by meaning and by words, and combines both. */
  async search(query: string, limit: number): Promise<SearchHit[]> {
    const cleaned = cleanText(query);
    if (cleaned === '')
      throw new LibraryError('INVALID_INPUT', 'The query is empty. Write what to search for.');
    if ((await this.#store.listFiles(0, 1)).total === 0) return [];

    const [embedding] = await this.#options.embedder.embed([cleaned]);
    const [byMeaning, byWords] = await Promise.all([
      this.#store.searchByMeaning(embedding!, CANDIDATES),
      this.#store.searchByWords(queryTerms(query), CANDIDATES),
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
          if (samePath.sha256 !== sha256 || samePath.status === 'failed') {
            await this.#stopJob(samePath.id, 'This file was replaced by a newer version.');
            const file = newRecord({
              ...source,
              id: samePath.id,
              createdAt: samePath.createdAt,
              sizeBytes,
              sha256,
            });
            const started = await this.#start(file, incoming, onProgress);
            return { outcome: 'updated', file: (await this.#store.getFile(file.id))!, job: started };
          }
          if (job) await this.#stopJob(samePath.id, 'The original file was changed back.');
          return { outcome: 'already_exists', file: samePath };
        }

        const sameContent = await this.#store.findByHash(sha256);
        if (sameContent?.status === 'failed') {
          const { id, name, type, origin, sourcePath, createdAt } = sameContent;
          const file = newRecord({ id, name, type, origin, sourcePath, createdAt, sizeBytes, sha256 });
          return { outcome: 'updated', file, job: await this.#start(file, incoming, onProgress) };
        }
        if (sameContent) {
          return { outcome: 'already_exists', file: sameContent, job: this.#jobs.get(sameContent.id) };
        }
        const file = newRecord({ ...source, sizeBytes, sha256 });
        return { outcome: 'added', file, job: await this.#start(file, incoming, onProgress) };
      });
    } finally {
      await rm(incoming, { force: true });
    }
  }

  /** Stores the copy and starts indexing. While a ready file is replaced, its old version stays in use. */
  async #start(file: FileRecord, incoming: string, onProgress?: ProgressListener): Promise<Job> {
    const copy = this.#copyPath(file);
    await mkdir(dirname(copy), { recursive: true });
    if (incoming !== copy) await rename(incoming, copy);

    const existing = await this.#store.getFile(file.id);
    if (!existing) await this.#store.createFile(file);
    else if (existing.status !== 'ready') await this.#store.updateFile(file.id, file);

    const stop = new AbortController();
    // Listen from the start. A small file can be indexed before the caller gets the job.
    const listeners = new Set<ProgressListener>(onProgress ? [onProgress] : []);
    let started = false;
    const run = this.#queue.then(() => {
      started = true;
      return this.#index(file, copy, stop.signal, listeners);
    });
    this.#queue = run.catch(() => undefined);
    const done = new Promise<FileRecord>((resolve, reject) => {
      run.then(resolve, reject);
      // A job that is still waiting for its turn can stop at once.
      stop.signal.addEventListener('abort', () => {
        if (!started) reject(stop.signal.reason);
      });
    });
    const job: Job = { file, stop, listeners, done };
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
  ): Promise<FileRecord> {
    const { embedder } = this.#options;
    const isReplacement = async () => (await this.#store.getFile(file.id))?.status === 'ready';
    try {
      const report = async (stage: Progress['stage'], percent: number) => {
        signal.throwIfAborted();
        const progress = { stage, percent };
        if (!(await isReplacement())) await this.#store.updateFile(file.id, { progress });
        for (const listener of listeners) listener(progress);
      };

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
        await report('chunking', 20);
        const pieces = splitIntoChunks(merged.sections);
        const sections: Section[] = merged.sections.map(({ text, location }) => ({ text, location }));
        const { warnings } = merged;

        const chunks: Chunk[] = [];
        for (let start = 0; start < pieces.length; start += EMBED_BATCH) {
          await report('embedding', 25 + Math.floor((start / pieces.length) * 74));
          const batch = pieces.slice(start, start + EMBED_BATCH);
          const vectors = await embedder.embed(
            batch.map((piece) => cleanText([file.name, headingsOf(piece.location), piece.text].join('\n'))),
            signal,
          );
          for (const [index, piece] of batch.entries()) {
            chunks.push({
              id: randomUUID(),
              fileId: file.id,
              position: start + index,
              text: piece.text,
              searchText: toSearchText(piece.text),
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
        await this.#store.commitContent(ready, { sections, chunks, embeddingModel: embedder.model });
        await this.#removeOtherCopies(copy);
        return ready;
      } finally {
        await rm(join(this.#options.filesDir, 'work'), {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 20,
        });
      }
    } catch (error) {
      // Keep the copy of a failed file, so it can be retried. Other copies are of no use.
      if ((await this.#store.getFile(file.id))?.sha256 === file.sha256) await this.#removeOtherCopies(copy);
      else await rm(copy, { force: true });
      const reason = signal.aborted ? signal.reason : error;
      if (!(reason instanceof LibraryError) || reason.cause) {
        this.#options.logError(`Indexing file ${file.id} failed`, reason);
      }
      if (!signal.aborted && !(await isReplacement())) {
        await this.#store.updateFile(file.id, {
          status: 'failed',
          progress: null,
          error: describeError(reason),
          updatedAt: new Date().toISOString(),
        });
      }
      throw reason;
    }
  }

  /** Each version has its own copy, named after its content. */
  #copyPath(file: FileRecord): string {
    return join(this.#options.filesDir, file.id, file.sha256);
  }

  async #removeOtherCopies(keep: string): Promise<void> {
    const folder = dirname(keep);
    for (const name of await readdir(folder)) {
      if (join(folder, name) !== keep) await rm(join(folder, name), { force: true });
    }
  }

  async #stopJob(id: string, message: string): Promise<void> {
    const job = this.#jobs.get(id);
    if (!job) return;
    job.stop.abort(new LibraryError('FILE_NOT_FOUND', message));
    await job.done.catch(() => undefined);
  }

  async #exclusive<T>(action: () => Promise<T>): Promise<T> {
    const result = this.#lock.then(action);
    this.#lock = result.catch(() => undefined);
    return result;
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
    createdAt: source.createdAt ?? now,
    updatedAt: now,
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
