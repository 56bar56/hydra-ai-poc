import { extname } from 'node:path';
import { LibraryError } from './errors.ts';
import type { FileType } from './types.ts';

export const DEFAULT_CODE_EXTENSIONS = (
  '.bat .c .cc .cpp .cs .css .go .graphql .h .hpp .html .ini .java .js .json .jsx .kt .lua .mjs .php .proto ' +
  '.ps1 .py .r .rb .rs .scala .scss .sh .sql .svelte .swift .toml .ts .tsx .vue .xml .yaml .yml'
).split(' ');

const FIXED_TYPES: Record<string, FileType> = {
  '.txt': 'text',
  '.log': 'text',
  '.csv': 'text',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.xlsx': 'xlsx',
  '.pptx': 'pptx',
};

export function fileTypeOf(name: string, codeExtensions: string[]): FileType {
  const extension = extname(name).toLowerCase();
  const type = FIXED_TYPES[extension] ?? (codeExtensions.includes(extension) ? 'code' : undefined);
  if (type) return type;
  const supported = [...Object.keys(FIXED_TYPES), ...codeExtensions].join(' ');
  throw new LibraryError(
    'UNSUPPORTED_TYPE',
    `Files ending in "${extension || '(no extension)'}" are not supported. Supported: ${supported}`,
  );
}

/** Rejects files whose first bytes do not fit their extension. */
export function checkFirstBytes(type: FileType, start: Buffer): void {
  const isPdf = start.subarray(0, 1024).includes('%PDF-');
  const isZip = start.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const isOldOffice = start.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));

  if (type === 'docx' || type === 'xlsx' || type === 'pptx') {
    if (isOldOffice) {
      throw new LibraryError(
        'EXTRACTION_FAILED',
        `This .${type} file is password-protected or in an old Office format. Save it without a password as .${type}, then add it again.`,
      );
    }
    if (!isZip) throw mismatch(type);
    return;
  }
  if (type === 'pdf') {
    if (!isPdf) throw mismatch(type);
    return;
  }
  const isUtf16 = (start[0] === 0xff && start[1] === 0xfe) || (start[0] === 0xfe && start[1] === 0xff);
  if (
    start.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
    isZip ||
    isOldOffice ||
    (!isUtf16 && start.includes(0))
  ) {
    throw mismatch(type);
  }
}

function mismatch(type: FileType): LibraryError {
  return new LibraryError(
    'UNSUPPORTED_TYPE',
    `The content of this file does not match its extension. It is not a valid ${type} file.`,
  );
}
