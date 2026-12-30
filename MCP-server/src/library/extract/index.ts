import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import type { ExtractedSection } from '../chunker.ts';
import { LibraryError, type ErrorCode } from '../errors.ts';
import type { FileType, Warning } from '../types.ts';
import { decodeText } from './text.ts';

export interface Extraction {
  sections: ExtractedSection[];
  warnings: Warning[];
}

export type WorkerResult =
  { extraction: Extraction } | { error: { code: ErrorCode; message: string; detail: string } };

const TIME_LIMIT_MS = 120_000;

export async function extractFile(
  path: string,
  type: FileType,
  signal: AbortSignal,
  timeLimitMs = TIME_LIMIT_MS,
): Promise<Extraction> {
  const extraction =
    type === 'text' || type === 'markdown' || type === 'code'
      ? decodeText(await readFile(path, { signal }), type === 'markdown')
      : await extractInWorker(path, type, signal, timeLimitMs);
  if (!extraction.sections.some((section) => section.text.trim() !== '')) {
    throw new LibraryError(
      'NO_TEXT_FOUND',
      type === 'pdf'
        ? 'No text was found in this PDF. It may be scanned pages, which are not supported yet.'
        : 'No text was found in this file.',
    );
  }
  return extraction;
}

/** Large documents take seconds to read, so this runs outside the main thread and can be stopped. */
function extractInWorker(
  path: string,
  type: FileType,
  signal: AbortSignal,
  timeLimitMs: number,
): Promise<Extraction> {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
  const worker = new Worker(new URL(`./worker.${extension}`, import.meta.url), {
    workerData: { path, type },
    resourceLimits: { maxOldGenerationSizeMb: 1024 },
    stdout: true, // stdout belongs to MCP
  });
  worker.stdout.pipe(process.stderr, { end: false });

  return new Promise<Extraction>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new LibraryError(
          'EXTRACTION_FAILED',
          'Reading this file took too long. Split it into smaller files.',
        ),
      );
    }, timeLimitMs);
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();

    const settle = (finish: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      finish();
    };
    worker.once('message', (result: WorkerResult) => {
      settle(() => {
        if ('extraction' in result) resolve(result.extraction);
        else {
          reject(new LibraryError(result.error.code, result.error.message, { cause: result.error.detail }));
        }
      });
    });
    worker.once('error', (cause) => settle(() => reject(damaged(type, cause))));
    worker.once('exit', () => settle(() => reject(damaged(type, 'The reader stopped early'))));
  }).finally(() => worker.terminate());
}

export function damaged(type: FileType, cause: unknown): LibraryError {
  return new LibraryError(
    'EXTRACTION_FAILED',
    `This .${type} file is damaged or could not be read. Open it to check it, save a new copy, then add it again.`,
    { cause },
  );
}
