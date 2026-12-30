import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorker, OEM, type Worker } from 'tesseract.js';
import type { OcrLanguage } from '../config.ts';
import { LibraryError } from '../library/errors.ts';
import type { OcrEngine, OcrEngineResult } from './types.ts';

const DEFAULT_DATA_DIR = fileURLToPath(new URL('../../ocr-data/', import.meta.url));

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
}

export class TesseractEngine implements OcrEngine {
  readonly #dataDir: string;
  #worker: Worker | undefined;
  #languageKey = '';
  #closing: Promise<void> = Promise.resolve();

  constructor(options: { dataDir?: string } = {}) {
    this.#dataDir = options.dataDir ?? DEFAULT_DATA_DIR;
  }

  async recognize(
    png: Buffer,
    languages: readonly OcrLanguage[],
    signal: AbortSignal,
  ): Promise<OcrEngineResult> {
    signal.throwIfAborted();
    await this.#closing;
    const key = languages.join('+');

    if (!this.#worker || this.#languageKey !== key) {
      await this.#discard();
      await this.#assertModels(languages);
      try {
        this.#worker = await createWorker(key, OEM.LSTM_ONLY, {
          langPath: this.#dataDir,
          gzip: true,
          cacheMethod: 'none',
          logger: () => {},
        });
        this.#languageKey = key;
      } catch (cause) {
        throw new LibraryError(
          'OCR_UNAVAILABLE',
          'OCR could not start. Run "pnpm build" to prepare the local language files, then restart the server.',
          { cause },
        );
      }
    }

    const worker = this.#worker;
    let onAbort!: () => void;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => {
        this.#discard();
        reject(abortError(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });

    try {
      const result = await Promise.race([worker.recognize(png), aborted]);
      return {
        text: result.data.text ?? '',
        confidence: Number(result.data.confidence ?? 0),
      };
    } catch (cause) {
      if (signal.aborted) throw abortError(signal);
      this.#discard();
      if (cause instanceof LibraryError) throw cause;
      throw new LibraryError('OCR_FAILED', 'OCR failed while reading this image.', { cause });
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  async close(): Promise<void> {
    await this.#discard();
  }

  async #assertModels(languages: readonly OcrLanguage[]): Promise<void> {
    for (const language of languages) {
      const file = join(this.#dataDir, `${language}.traineddata.gz`);
      try {
        await access(file);
      } catch (cause) {
        throw new LibraryError(
          'OCR_UNAVAILABLE',
          `OCR language data for "${language}" is missing. Run "pnpm build", then restart the server.`,
          { cause },
        );
      }
    }
  }

  #discard(): Promise<void> {
    const worker = this.#worker;
    this.#worker = undefined;
    this.#languageKey = '';
    if (!worker) return this.#closing;
    this.#closing = this.#closing
      .then(() => worker.terminate())
      .then(() => undefined)
      .catch(() => undefined);
    return this.#closing;
  }
}
