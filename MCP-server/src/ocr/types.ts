import type { OcrLanguage } from '../config.ts';

export interface OcrEngineResult {
  text: string;
  confidence: number;
}

export interface OcrEngine {
  /** `png` is already decoded, oriented, grayscale, and size-checked. */
  recognize(png: Buffer, languages: readonly OcrLanguage[], signal: AbortSignal): Promise<OcrEngineResult>;
  close(): Promise<void>;
}

export interface OcrResult {
  text: string;
  confidence: number;
  languages: OcrLanguage[];
  status: 'recognized' | 'empty' | 'skipped';
}

export interface RawImageMeta {
  width: number;
  height: number;
  channels: 4;
  encoding: 'gzip';
}
