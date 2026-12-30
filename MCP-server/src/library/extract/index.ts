import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import type { RawImageMeta } from '../../ocr/types.ts';
import type { ExtractedSection } from '../chunker.ts';
import { LibraryError, type ErrorCode } from '../errors.ts';
import type { FileType, Location } from '../types.ts';
import type { ExtractContext } from './context.ts';
import { decodeText } from './text.ts';

export interface ExtractedImage {
  /** Absolute path inside this job's scratch directory. */
  path: string;
  location: Location;
  /** Present when the parser rendered PDF pixels to raw RGBA. */
  raw?: RawImageMeta;
  /** Page/sheet context needed by the chunker, if any. */
  context?: string;
  /** Native text on the same page, used to discard duplicate OCR text. */
  dedupeText?: string;
}

export type ExtractionBlock =
  { kind: 'section'; section: ExtractedSection } | { kind: 'image'; image: ExtractedImage };

export interface Extraction {
  blocks: ExtractionBlock[];
  warnings: string[];
}

export interface ExtractOptions {
  /** Required when OCR is enabled and images may be written. */
  workDir?: string;
  ocrEnabled?: boolean;
  maxImages?: number;
  maxImageBytes?: number;
  maxImagePixels?: number;
  pdfRenderScale?: number;
  minImageSide?: number;
  /** Explicit override used by timeout tests. */
  timeLimitMs?: number;
}

export interface WorkerData {
  path: string;
  type: FileType;
  context: Required<
    Pick<
      ExtractOptions,
      | 'workDir'
      | 'ocrEnabled'
      | 'maxImages'
      | 'maxImageBytes'
      | 'maxImagePixels'
      | 'minImageSide'
      | 'pdfRenderScale'
    >
  >;
}

export type WorkerResult =
  { extraction: Extraction } | { error: { code: ErrorCode; message: string; detail: string } };

const DEFAULT_TIME_LIMIT_MS = 120_000;
const OCR_TIME_LIMIT_MS = 300_000;

export async function extractFile(
  path: string,
  type: FileType,
  signal: AbortSignal,
  options: ExtractOptions = {},
): Promise<Extraction> {
  const ocrEnabled = options.ocrEnabled ?? false;
  const timeLimitMs = options.timeLimitMs ?? (ocrEnabled ? OCR_TIME_LIMIT_MS : DEFAULT_TIME_LIMIT_MS);
  const context: ExtractContext = {
    workDir: options.workDir ?? '',
    ocrEnabled,
    maxImages: options.maxImages ?? 100,
    maxImageBytes: options.maxImageBytes ?? 20 * 1024 * 1024,
    maxImagePixels: options.maxImagePixels ?? 25_000_000,
    minImageSide: options.minImageSide ?? 48,
    pdfRenderScale: options.pdfRenderScale ?? 3,
  };
  return type === 'text' || type === 'markdown' || type === 'code'
    ? decodeText(await readFile(path, { signal }), type === 'markdown')
    : await extractInWorker(path, type, signal, timeLimitMs, context);
}

/** The text sections in document order, for the current text-only indexer. */
export function sectionsOf(extraction: Extraction): ExtractedSection[] {
  return extraction.blocks.flatMap((block) => (block.kind === 'section' ? [block.section] : []));
}

/** Large documents take seconds to read, so this runs outside the main thread and can be stopped. */
function extractInWorker(
  path: string,
  type: FileType,
  signal: AbortSignal,
  timeLimitMs: number,
  context: ExtractContext,
): Promise<Extraction> {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
  const worker = new Worker(new URL(`./worker.${extension}`, import.meta.url), {
    workerData: { path, type, context } satisfies WorkerData,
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
