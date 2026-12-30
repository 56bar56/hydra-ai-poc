import { readFile, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { OcrLanguage } from '../config.ts';
import { LibraryError } from '../library/errors.ts';
import { prepareImage } from './image.ts';
import type { OcrEngine, OcrResult, RawImageMeta } from './types.ts';

const gunzipAsync = promisify(gunzip);

export interface OcrServiceConfig {
  enabled: boolean;
  languages: OcrLanguage[];
  maxImageBytes: number;
  maxImagePixels: number;
  maxImagesPerDocument: number;
  imageTimeoutMs: number;
  minImageSide: number;
  pdfRenderScale: number;
}

export interface RecognizeOptions {
  languages?: readonly OcrLanguage[];
  signal?: AbortSignal;
  enforceMinSide?: boolean;
}

export class OcrService {
  readonly config: OcrServiceConfig;
  readonly #engine: OcrEngine;
  #tail: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(config: OcrServiceConfig, engine: OcrEngine) {
    this.config = config;
    this.#engine = engine;
  }

  async recognizeEncoded(data: Buffer, options: RecognizeOptions = {}): Promise<OcrResult> {
    const languages = this.#languages(options.languages);
    if (data.length > this.config.maxImageBytes) {
      throw new LibraryError('FILE_TOO_LARGE', 'The image is larger than the OCR image limit.');
    }
    return this.#enqueue(options, (signal) =>
      this.#recognizePrepared({ data }, languages, options.enforceMinSide ?? false, signal),
    );
  }

  async recognizeFile(
    path: string,
    raw: RawImageMeta | undefined,
    options: RecognizeOptions = {},
  ): Promise<OcrResult> {
    const languages = this.#languages(options.languages);
    const info = await stat(path);
    if (raw) {
      const expected = raw.width * raw.height * raw.channels;
      if (raw.width * raw.height > this.config.maxImagePixels) {
        throw new LibraryError('OCR_FAILED', 'The image has too many pixels.');
      }
      if (info.size > expected + 4096) {
        throw new LibraryError('OCR_FAILED', 'The rendered image has an unexpected size.');
      }
    } else if (info.size > this.config.maxImageBytes) {
      throw new LibraryError('FILE_TOO_LARGE', 'The image is larger than the OCR image limit.');
    }

    const stored = await readFile(path);
    let data = stored;
    if (raw) {
      try {
        data = await gunzipAsync(stored);
      } catch (cause) {
        throw new LibraryError('OCR_FAILED', 'The rendered image could not be decompressed.', {
          cause,
        });
      }
      if (data.length !== raw.width * raw.height * raw.channels) {
        throw new LibraryError('OCR_FAILED', 'The rendered image is incomplete.');
      }
    }
    return this.#enqueue(options, (signal) =>
      this.#recognizePrepared({ data, raw }, languages, options.enforceMinSide ?? true, signal),
    );
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.#engine.close();
  }

  #languages(requested?: readonly OcrLanguage[]): OcrLanguage[] {
    if (!this.config.enabled) {
      throw new LibraryError(
        'OCR_UNAVAILABLE',
        'OCR is turned off in library.config.json. Set ocr.enabled to true, then restart the server.',
      );
    }
    const languages = requested ?? this.config.languages;
    if (languages.length === 0 || new Set(languages).size !== languages.length) {
      throw new LibraryError('INVALID_INPUT', 'Choose one or more different OCR languages.');
    }
    for (const language of languages) {
      if (!this.config.languages.includes(language)) {
        throw new LibraryError(
          'INVALID_INPUT',
          `OCR language "${language}" is not enabled. Allowed languages: ${this.config.languages.join(', ')}.`,
        );
      }
    }
    return [...languages];
  }

  #enqueue<T>(options: RecognizeOptions, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.#closed) {
      return Promise.reject(new LibraryError('OCR_UNAVAILABLE', 'The server is shutting down.'));
    }
    const outer = options.signal;
    if (outer?.aborted) return Promise.reject(abortError(outer));

    const run = this.#tail.then(async () => {
      if (outer?.aborted) throw abortError(outer);
      const timeout = AbortSignal.timeout(this.config.imageTimeoutMs);
      const combined = outer ? AbortSignal.any([outer, timeout]) : timeout;
      try {
        return await workWithAbort(work, combined);
      } catch (cause) {
        if (outer?.aborted) throw abortError(outer);
        if (timeout.aborted) {
          throw new LibraryError('OCR_FAILED', 'OCR took too long for one image.');
        }
        throw cause;
      }
    });
    this.#tail = run.then(
      () => undefined,
      () => undefined,
    );

    if (!outer) return run;
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(abortError(outer));
      outer.addEventListener('abort', onAbort, { once: true });
      run.then(
        (value) => {
          outer.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (error) => {
          outer.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  async #recognizePrepared(
    source: { data: Buffer; raw?: RawImageMeta },
    languages: OcrLanguage[],
    enforceMinSide: boolean,
    signal: AbortSignal,
  ): Promise<OcrResult> {
    const prepared = await prepareImage(source, {
      maxImagePixels: this.config.maxImagePixels,
      minImageSide: this.config.minImageSide,
      enforceMinSide,
    });
    if (prepared.kind === 'skipped') {
      return { text: '', confidence: 0, languages, status: 'skipped' };
    }

    const result = await this.#engine.recognize(prepared.data, languages, signal);
    const text = normalizeOcrText(result.text);
    return {
      text,
      confidence: clampConfidence(result.confidence),
      languages,
      status: text === '' ? 'empty' : 'recognized',
    };
  }
}

async function workWithAbort<T>(work: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw abortError(signal);
  const controller = new AbortController();
  let rejectAbort!: (error: Error) => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  const onAbort = () => {
    const error = abortError(signal);
    controller.abort(error);
    rejectAbort(error);
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await Promise.race([work(controller.signal), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
}

function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

// eslint-disable-next-line no-control-regex
const UNSAFE_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function normalizeOcrText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(UNSAFE_CONTROL_CHARS, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
