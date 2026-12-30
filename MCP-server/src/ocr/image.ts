import sharp, { type Metadata, type Sharp } from 'sharp';
import { LibraryError } from '../library/errors.ts';
import type { RawImageMeta } from './types.ts';

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'tiff']);

export type PreparedImage =
  { kind: 'ready'; data: Buffer; width: number; height: number } | { kind: 'skipped'; reason: 'too-small' };

export interface PrepareOptions {
  maxImagePixels: number;
  minImageSide: number;
  enforceMinSide: boolean;
}

export async function prepareImage(
  input: { data: Buffer; raw?: RawImageMeta },
  options: PrepareOptions,
): Promise<PreparedImage> {
  let width: number;
  let height: number;
  let orientation = 1;
  let pipeline: Sharp;

  if (input.raw) {
    width = input.raw.width;
    height = input.raw.height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw ocrFailed('The image dimensions are not valid.');
    }
    if (width * height > options.maxImagePixels) throw ocrFailed('The image has too many pixels.');
    if (input.data.length !== width * height * input.raw.channels) {
      throw ocrFailed('The image data does not match its dimensions.');
    }
    pipeline = sharp(input.data, {
      raw: { width, height, channels: input.raw.channels },
      limitInputPixels: options.maxImagePixels,
    });
  } else {
    if (input.data.length === 0) throw ocrFailed('The image is empty.');
    let meta: Metadata;
    try {
      meta = await sharp(input.data, {
        animated: false,
        limitInputPixels: options.maxImagePixels,
      }).metadata();
    } catch (cause) {
      throw ocrFailed('The image is damaged or not a supported image format.', cause);
    }
    if (!meta.width || !meta.height || !meta.format || !ALLOWED_FORMATS.has(meta.format)) {
      throw ocrFailed('The image format is not supported. Use PNG, JPEG, WebP, GIF, or TIFF.');
    }
    if ((meta.pages ?? 1) > 1) throw ocrFailed('Use a single-page image.');
    width = meta.width;
    height = meta.height;
    orientation = meta.orientation ?? 1;
    pipeline = sharp(input.data, {
      animated: false,
      limitInputPixels: options.maxImagePixels,
    });
  }

  if (width * height > options.maxImagePixels) throw ocrFailed('The image has too many pixels.');

  const orientedWidth = orientation >= 5 ? height : width;
  const orientedHeight = orientation >= 5 ? width : height;
  if (options.enforceMinSide && Math.min(orientedWidth, orientedHeight) < options.minImageSide) {
    return { kind: 'skipped', reason: 'too-small' };
  }

  pipeline = pipeline.rotate().flatten({ background: '#ffffff' });
  if (
    orientedWidth <= 1200 &&
    orientedHeight <= 1200 &&
    orientedWidth * orientedHeight * 4 <= options.maxImagePixels
  ) {
    pipeline = pipeline.resize({
      width: orientedWidth * 2,
      height: orientedHeight * 2,
      kernel: 'lanczos3',
      fit: 'fill',
    });
  }

  try {
    const result = await pipeline.grayscale().normalize().png({ compressionLevel: 6 }).toBuffer({
      resolveWithObject: true,
    });
    return {
      kind: 'ready',
      data: result.data,
      width: result.info.width,
      height: result.info.height,
    };
  } catch (cause) {
    throw ocrFailed('The image could not be prepared for OCR.', cause);
  }
}

function ocrFailed(message: string, cause?: unknown): LibraryError {
  return new LibraryError('OCR_FAILED', message, cause === undefined ? undefined : { cause });
}
