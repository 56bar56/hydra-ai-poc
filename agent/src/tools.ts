import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Source } from './events.ts';

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolResult {
  /** What the model reads, unless there are sources. */
  text: string;
  isError: boolean;
  /** Set for search results. */
  sources?: Source[];
  /** Set for list_files: the names of the files that can be searched. */
  fileNames?: string[];
}

export interface Tools {
  list: Tool[];
  call: (name: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<ToolResult>;
  close: () => Promise<void>;
}

interface SearchResults {
  results: {
    file_id: string;
    file_name: string;
    location: { kind: string; page?: number; slide?: number; sheet?: string; headings?: string[] };
    text: string;
  }[];
}

interface FileList {
  files: { name: string; status: string }[];
}

/** Connects to the MCP server. Tools that are not allowed are hidden, and calling them fails. */
export async function connectTools(url: string, token: string, allowed: string[]): Promise<Tools> {
  const client = new Client({ name: 'hydra-agent', version: '0.1.0' });
  const requestInit = { headers: { authorization: `Bearer ${token}` } };
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit }));
  const { tools } = await client.listTools();
  return {
    list: tools
      .filter(({ name }) => allowed.includes(name))
      .map(({ name, description = '', inputSchema }) => ({ name, description, parameters: inputSchema })),
    call: async (name, input, signal) => {
      if (!allowed.includes(name)) return { text: `There is no tool named ${name}.`, isError: true };
      const result = await client.callTool({ name, arguments: input }, { signal });
      const text = result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
      if (result.isError) return { text, isError: true };
      if (name === 'list_files') {
        const { files } = result.structuredContent as unknown as FileList;
        const ready = files.filter(({ status }) => status === 'ready');
        return { text, isError: false, fileNames: ready.map((file) => file.name) };
      }
      if (name !== 'search_files') return { text, isError: false };
      return {
        text,
        isError: false,
        sources: (result.structuredContent as unknown as SearchResults).results.map(toSource),
      };
    },
    close: () => client.close(),
  };
}

/** The places must be named like in GET /api/documents/:id/passages, so the UI can open them. */
function toSource({ file_id, file_name, location, text }: SearchResults['results'][number]): Source {
  const source = { documentId: file_id, documentName: file_name, passage: text.trim() };
  if (location.kind === 'page' || location.kind === 'slide') {
    return { ...source, location: { kind: location.kind, value: String(location[location.kind]) } };
  }
  if (location.kind === 'sheet') return { ...source, location: { kind: 'sheet', value: location.sheet! } };
  return { ...source, location: { kind: 'section', value: location.headings?.at(-1) ?? file_name } };
}
