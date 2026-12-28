import type { Source } from './events.ts';

/** One result of the search_files tool, see MCP-server/src/present.ts. */
export interface SearchResult {
  file_id: string;
  file_name: string;
  /** The name of the location. The MCP server decides it, so that the UI can open it. */
  place: Source['location'];
  text: string;
}

export function toSource({ file_id, file_name, place, text }: SearchResult): Source {
  return { documentId: file_id, documentName: file_name, location: place, passage: text.trim() };
}
