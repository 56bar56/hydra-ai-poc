import type { OcrService } from '../../ocr/service.ts';
import type { ExtractedSection } from '../chunker.ts';
import { LibraryError } from '../errors.ts';
import type { Warning } from '../types.ts';
import type { Extraction } from './index.ts';
import { otherWarning } from './warnings.ts';

export interface MergeResult {
  sections: ExtractedSection[];
  warnings: Warning[];
  recognizedImages: number;
}

export interface MergeOptions {
  ocr: OcrService;
  signal: AbortSignal;
  onProgress?: (done: number, total: number) => Promise<void> | void;
}

export async function mergeOcr(extraction: Extraction, options: MergeOptions): Promise<MergeResult> {
  const sections: ExtractedSection[] = [];
  const warnings = [...extraction.warnings];
  const totalImages = extraction.blocks.filter((block) => block.kind === 'image').length;

  let done = 0;
  let recognized = 0;
  let empty = 0;
  let failed = 0;
  let unavailableCount = 0;
  let unavailable: LibraryError | undefined;

  for (const block of extraction.blocks) {
    if (block.kind === 'section') {
      sections.push(block.section);
      continue;
    }

    if (done === 0 && totalImages > 0) await options.onProgress?.(0, totalImages);
    if (unavailable) {
      unavailableCount++;
      done++;
      await options.onProgress?.(done, totalImages);
      continue;
    }

    try {
      const result = await options.ocr.recognizeFile(block.image.path, block.image.raw, {
        signal: options.signal,
        enforceMinSide: true,
      });

      if (result.status === 'recognized') {
        if (!(block.image.dedupeText && isDuplicateOcrText(result.text, block.image.dedupeText))) {
          recognized++;
          const ending =
            block.image.location.kind === 'page' || block.image.location.kind === 'slide' ? '\n\n' : '\n';
          sections.push({
            text: `${result.text}${ending}`,
            location: block.image.location,
            ...(block.image.context !== undefined ? { context: block.image.context } : {}),
          });
        }
      } else if (result.status === 'empty') {
        empty++;
      }
      // status === 'skipped' means a tiny embedded decoration; no warning.
    } catch (cause) {
      if (options.signal.aborted) throw options.signal.reason;
      if (cause instanceof LibraryError && cause.code === 'OCR_UNAVAILABLE') {
        unavailable = cause;
        unavailableCount++;
      } else {
        failed++;
      }
    } finally {
      done++;
      await options.onProgress?.(done, totalImages);
    }
  }

  if (recognized > 0) {
    warnings.push(
      otherWarning(`OCR read text from ${recognized} image(s). It may contain mistakes.`, recognized),
    );
  }
  if (empty > 0) {
    warnings.push(otherWarning(`OCR found no text in ${empty} image(s).`, empty));
  }
  if (failed > 0) {
    warnings.push(otherWarning(`OCR could not read ${failed} image(s), so their text is missing.`, failed));
  }
  if (unavailable && unavailableCount > 0) {
    warnings.push(
      otherWarning(
        `OCR is unavailable, so text in ${unavailableCount} image(s) was not read.`,
        unavailableCount,
      ),
    );
  }

  const hasText = sections.some((section) => section.text.trim() !== '');
  if (!hasText && unavailable) throw unavailable;

  return { sections, warnings, recognizedImages: recognized };
}

export function isDuplicateOcrText(candidate: string, nativeText: string): boolean {
  const tokenize = (value: string) => value.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  const candidateTokens = new Set(tokenize(candidate));
  if (candidateTokens.size < 5) return false;
  const nativeTokens = new Set(tokenize(nativeText));
  let shared = 0;
  for (const token of candidateTokens) if (nativeTokens.has(token)) shared++;
  return shared / candidateTokens.size >= 0.8;
}
