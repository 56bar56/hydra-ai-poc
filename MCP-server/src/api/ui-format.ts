import { MAX_SCORE, type SearchHit } from '../library/library.ts';
import { namePlace } from '../library/locations.ts';
import type { CollectionRecord, FileRecord, FileType, Location, Section, Warning } from '../library/types.ts';

// The formats the UI expects. They are defined in barbot/src/api/types.ts, and
// test/documents-api.test.ts checks that both stay the same.

const TYPES = {
  pdf: 'pdf',
  docx: 'docx',
  pptx: 'pptx',
  xlsx: 'xlsx',
  markdown: 'md',
  text: 'txt',
  code: 'code',
} as const satisfies Record<FileType, string>;

/** The types the UI lets a user upload. The bot can also add the others. */
export const UPLOAD_TYPES: FileType[] = ['pdf', 'docx', 'pptx', 'xlsx', 'markdown'];

export function toDocument(file: FileRecord) {
  return {
    id: file.id,
    name: file.name,
    type: TYPES[file.type],
    sizeBytes: file.sizeBytes,
    status: file.status,
    error: file.error && toDocumentError(file.error.code),
    uploadedAt: file.createdAt,
    version: file.version,
    versionUploadedAt: file.versionCreatedAt,
    replacement: file.replacement && {
      name: file.replacement.name,
      status: file.replacement.status,
      error: file.replacement.error && toDocumentError(file.replacement.error.code),
    },
    warnings: file.warnings.map((warning) => toWarning(warning, file.name)),
  };
}

function toWarning({ code, message, count, locations }: Warning, fileName: string) {
  return {
    code: code.toLowerCase() as Lowercase<typeof code>,
    message,
    count,
    // In a Word document without headings, only the number of pictures is known.
    locations: locations
      .filter((location) => location.kind !== 'section' || location.headings.length > 0)
      .map((location) => namePlace(location, fileName)),
  };
}

export function toCollection({ id, name, description, fileIds, createdAt }: CollectionRecord) {
  return { id, name, description, documentIds: fileIds, createdAt };
}

function toDocumentError(code: string): 'password_protected' | 'unreadable' | 'internal' {
  if (code === 'PASSWORD_PROTECTED') return 'password_protected';
  return code === 'EXTRACTION_FAILED' || code === 'NO_TEXT_FOUND' ? 'unreadable' : 'internal';
}

/** Joins sections from the same page, slide, sheet or heading. Nothing is repeated. */
export function toPassages(file: FileRecord, sections: Section[]) {
  const passages: { location: ReturnType<typeof namePlace>; text: string }[] = [];
  let lastPlace = '';
  for (const { location, text } of sections) {
    const place = placeOf(location);
    if (passages.length > 0 && place === lastPlace) passages.at(-1)!.text += text;
    else passages.push({ location: namePlace(location, file.name), text });
    lastPlace = place;
  }
  return passages
    .map(({ location, text }) => ({ location, text: text.trim() }))
    .filter(({ text }) => text !== '');
}

export function toSearchHit(hit: SearchHit) {
  return {
    documentId: hit.fileId,
    documentName: hit.fileName,
    location: namePlace(hit.location, hit.fileName),
    text: hit.text,
    score: Math.min(1, hit.score / MAX_SCORE),
  };
}

function placeOf(location: Location): string {
  switch (location.kind) {
    case 'page':
      return `page ${location.page}`;
    case 'slide':
      return `slide ${location.slide}`;
    case 'sheet':
      return `sheet ${location.sheet}`;
    case 'section':
    case 'lines':
      return `section ${JSON.stringify(location.headings ?? [])}`;
  }
}
