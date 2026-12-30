import type { FileRecord, Location } from './library/types.ts';
import type { AddResult, SearchHit } from './library/library.ts';
import type { TextPage } from './library/paging.ts';
import { namePlace } from './library/locations.ts';

// The API and the MCP tools return the same shapes, so both are made here.

export function presentFile(file: FileRecord) {
  return {
    id: file.id,
    name: file.name,
    type: file.type,
    origin: file.origin,
    source_path: file.sourcePath,
    size_bytes: file.sizeBytes,
    status: file.status,
    progress: file.progress,
    error: file.error,
    warnings: file.warnings.map(({ message }) => message),
    created_at: file.createdAt,
    updated_at: file.updatedAt,
  };
}

export function presentAdded({ outcome, file }: AddResult) {
  return { result: outcome, file: presentFile(file) };
}

export function presentList(list: { files: FileRecord[]; total: number }, page: number, pageSize: number) {
  return {
    files: list.files.map(presentFile),
    total: list.total,
    page,
    next_page: page * pageSize < list.total ? page + 1 : null,
  };
}

export function presentPage({ file, page }: { file: FileRecord; page: TextPage }) {
  return {
    file_id: file.id,
    file_name: file.name,
    page: page.page,
    total_pages: page.totalPages,
    next_page: page.nextPage,
    from: presentLocation(page.from),
    to: presentLocation(page.to),
    text: page.text,
  };
}

export function presentHits(hits: SearchHit[]) {
  return {
    results: hits.map((hit) => ({
      file_id: hit.fileId,
      file_name: hit.fileName,
      location: presentLocation(hit.location),
      place: namePlace(hit.location, hit.fileName),
      score: Number(hit.score.toFixed(5)),
      text: hit.text,
    })),
  };
}

export function presentDeleted(file: FileRecord) {
  return { deleted: true, file_id: file.id, file_name: file.name };
}

/** `label` is ready to show. The other fields are for programs. */
export function presentLocation(location: Location) {
  const range = (word: string, from: number, to: number) =>
    from === to ? `${word} ${from}` : `${word}s ${from}-${to}`;
  switch (location.kind) {
    case 'lines':
      return {
        kind: location.kind,
        label: [...(location.headings ?? []), range('line', location.from, location.to)].join(' > '),
        from_line: location.from,
        to_line: location.to,
        ...(location.headings && { headings: location.headings }),
      };
    case 'page':
      return { kind: location.kind, label: `page ${location.page}`, page: location.page };
    case 'slide':
      return { kind: location.kind, label: `slide ${location.slide}`, slide: location.slide };
    case 'sheet':
      return {
        kind: location.kind,
        label: `sheet "${location.sheet}", ${range('row', location.fromRow, location.toRow)}`,
        sheet: location.sheet,
        from_row: location.fromRow,
        to_row: location.toRow,
      };
    case 'section': {
      const paragraphs = range('paragraph', location.fromParagraph, location.toParagraph);
      return {
        kind: location.kind,
        label: [...location.headings, paragraphs].join(' > '),
        headings: location.headings,
        from_paragraph: location.fromParagraph,
        to_paragraph: location.toParagraph,
      };
    }
  }
}
