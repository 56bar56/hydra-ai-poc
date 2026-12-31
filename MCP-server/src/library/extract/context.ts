import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RawImageMeta } from '../../ocr/types.ts';
import type { ExtractedSection } from '../chunker.ts';
import type { Location, Warning } from '../types.ts';
import type { Extraction, ExtractionBlock } from './index.ts';
import { otherWarning } from './warnings.ts';

export interface ExtractContext {
  workDir: string;
  ocrEnabled: boolean;
  maxImages: number;
  maxImageBytes: number;
  maxImagePixels: number;
  minImageSide: number;
  pdfRenderScale: number;
}

export interface PendingImage {
  /** Loads encoded image bytes, or returns already-rendered raw bytes. */
  load: () => Promise<{ data: Buffer; raw?: RawImageMeta } | null>;
  location: Location;
  context?: string;
  dedupeText?: string;
}

export type PendingBlock =
  { kind: 'section'; section: ExtractedSection } | { kind: 'image'; pending: PendingImage };

export class ExtractTools {
  readonly #context: ExtractContext;
  readonly #warnings: Warning[] = [];
  #count = 0;
  #limitWarned = false;
  #tooLarge = 0;
  #renderFailures = 0;

  constructor(context: ExtractContext) {
    this.#context = context;
  }

  get context(): ExtractContext {
    return this.#context;
  }

  noteTooLarge(): void {
    this.#tooLarge++;
  }

  async materialize(blocks: PendingBlock[]): Promise<Extraction> {
    const out: ExtractionBlock[] = [];
    for (const block of blocks) {
      if (block.kind === 'section') {
        out.push(block);
        continue;
      }
      if (!this.#context.ocrEnabled) continue;
      if (this.#count >= this.#context.maxImages) {
        if (!this.#limitWarned) {
          this.#limitWarned = true;
          this.#warnings.push(
            otherWarning(
              `Only the first ${this.#context.maxImages} image(s) were read with OCR; the rest were skipped.`,
            ),
          );
        }
        continue;
      }
      let loaded: Awaited<ReturnType<PendingImage['load']>>;
      try {
        loaded = await block.pending.load();
      } catch {
        this.#renderFailures++;
        continue;
      }
      if (!loaded) continue;
      if (!loaded.raw && loaded.data.length > this.#context.maxImageBytes) {
        this.noteTooLarge();
        continue;
      }
      const path = join(this.#context.workDir, `image-${String(this.#count + 1).padStart(4, '0')}.bin`);
      await writeFile(path, loaded.data, { flag: 'wx' });
      this.#count++;
      out.push({
        kind: 'image',
        image: {
          path,
          location: block.pending.location,
          ...(loaded.raw ? { raw: loaded.raw } : {}),
          ...(block.pending.context !== undefined ? { context: block.pending.context } : {}),
          ...(block.pending.dedupeText !== undefined ? { dedupeText: block.pending.dedupeText } : {}),
        },
      });
    }
    if (this.#tooLarge > 0) {
      this.#warnings.push(
        otherWarning(`${this.#tooLarge} image(s) were too large for OCR and were skipped.`, this.#tooLarge),
      );
    }
    if (this.#renderFailures > 0) {
      this.#warnings.push(
        otherWarning('Some PDF pages could not be rendered for OCR.', this.#renderFailures),
      );
    }
    return { blocks: out, warnings: this.#warnings };
  }
}
