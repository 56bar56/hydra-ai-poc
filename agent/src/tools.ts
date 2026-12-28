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
  /** Set for list_files. `total` also counts files that are not in `files`. */
  library?: FileList;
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

export interface FileList {
  files: { name: string; status: string }[];
  total: number;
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
        return { text, isError: false, library: result.structuredContent as unknown as FileList };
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

const LIMITED_TOOLS = ['search_files', 'list_files'];

/**
 * Keeps every tool call inside the files the user chose. The model never sees or sets `file_ids`.
 * Without a list, all files are used. With an empty list, none are.
 */
export function limitTools(tools: Tools, fileIds?: string[]): Tools {
  return {
    ...tools,
    list: tools.list.map((tool) => ({ ...tool, parameters: withoutFileIds(tool.parameters) })),
    call: async (name, input, signal) => {
      const rest = without(input, 'file_ids');
      if (!fileIds) return tools.call(name, rest, signal);
      if (LIMITED_TOOLS.includes(name)) return tools.call(name, { ...rest, file_ids: fileIds }, signal);
      if (typeof input.file_id === 'string' && fileIds.includes(input.file_id)) {
        return tools.call(name, rest, signal);
      }
      return { text: 'The user limited this question to other files.', isError: true };
    },
  };
}

function withoutFileIds(parameters: Record<string, unknown>): Record<string, unknown> {
  if (!parameters.properties) return parameters;
  return { ...parameters, properties: without(parameters.properties as Record<string, unknown>, 'file_ids') };
}

function without(object: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));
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
