import type { OcrLanguage } from '../config.ts';
import { LibraryError } from './errors.ts';

export const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_INLINE_IMAGE_BASE64_CHARS = 6_000_000;

export interface OcrImageInput {
  path?: string;
  image?: string;
  languages?: OcrLanguage[];
}

export type ParsedOcrImageInput =
  | { kind: 'path'; path: string; languages?: OcrLanguage[] }
  | { kind: 'inline'; data: Buffer; languages?: OcrLanguage[] };

const DATA_URL = /^data:image\/[a-z0-9.+-]+;base64,/i;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function parseOcrImageInput(input: OcrImageInput, maxImageBytes: number): ParsedOcrImageInput {
  const hasPath = input.path !== undefined;
  const hasImage = input.image !== undefined;
  if (hasPath === hasImage) {
    throw new LibraryError('INVALID_INPUT', 'Give exactly one of path or image.');
  }
  if (hasPath) {
    if (input.path!.trim() === '') throw new LibraryError('INVALID_INPUT', 'The path is empty.');
    return { kind: 'path', path: input.path!, languages: input.languages };
  }

  let encoded = input.image!;
  if (encoded.startsWith('data:')) {
    const match = DATA_URL.exec(encoded);
    if (!match) {
      throw new LibraryError('INVALID_INPUT', 'Use a base64 data URL with an image type.');
    }
    encoded = encoded.slice(match[0].length);
  }

  if (encoded.length === 0 || encoded.length > MAX_INLINE_IMAGE_BASE64_CHARS) {
    throw new LibraryError('FILE_TOO_LARGE', 'An inline image can be at most 4 MB after decoding.');
  }
  const limit = Math.min(MAX_INLINE_IMAGE_BYTES, maxImageBytes);
  if (encoded.length > Math.ceil(limit / 3) * 4 + 8) {
    throw new LibraryError('FILE_TOO_LARGE', 'An inline image can be at most 4 MB after decoding.');
  }
  if (encoded.length % 4 !== 0 || !BASE64.test(encoded)) {
    throw new LibraryError('INVALID_INPUT', 'The image value is not valid base64.');
  }
  const data = Buffer.from(encoded, 'base64');
  if (data.length === 0) throw new LibraryError('INVALID_INPUT', 'The image is empty.');
  if (data.length > limit) {
    throw new LibraryError('FILE_TOO_LARGE', 'An inline image can be at most 4 MB after decoding.');
  }
  return { kind: 'inline', data, languages: input.languages };
}
