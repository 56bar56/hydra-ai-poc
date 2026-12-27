/**
 * What the harness needs to do, in one small program: upload a file, wait until it is ready, search
 * for it like the bot does, and delete it.
 *
 *   LIBRARY_API_TOKEN=<token> node examples/harness-client.ts [file]
 */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const url = process.env.LIBRARY_URL ?? 'http://127.0.0.1:3717';
const headers = { authorization: `Bearer ${process.env.LIBRARY_API_TOKEN}` };

interface FileInfo {
  id: string;
  name: string;
  status: 'processing' | 'ready' | 'failed';
  progress: { stage: string; percent: number } | null;
  error: { code: string; message: string } | null;
}

/** Calls the API. Every error has the form { error: { code, message } }. */
async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url + path, { ...init, headers });
  const body = (await response.json()) as T & { error: { code: string; message: string } };
  if (!response.ok) throw new Error(`${body.error.code}: ${body.error.message}`);
  return body;
}

// 1. The user uploads a file.
const path = process.argv[2];
const name = path ? basename(path) : 'נוהל דוגמה.txt';
const data = path ? await readFile(path) : 'עובדים יכולים לעבוד מהבית יומיים בשבוע, באישור המנהל.';
const form = new FormData();
form.append('file', new Blob([data]), name);
const { file, result } = await api<{ file: FileInfo; result: string }>('/api/files', {
  method: 'POST',
  body: form,
});
console.log(`Uploaded "${file.name}" (${result})`);

// 2. Show progress until indexing ends.
let current = file;
while (current.status === 'processing') {
  console.log(`  ${current.progress?.stage} ${current.progress?.percent}%`);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  current = await api<FileInfo>(`/api/files/${file.id}`);
}
if (current.status === 'failed') throw new Error(`${current.error?.code}: ${current.error?.message}`);
console.log('Ready');

// 3. The bot uses the MCP tools. Give these tools to the model, and run the calls it asks for.
const client = new Client({ name: 'example-harness', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers } }));
try {
  const { tools } = await client.listTools();
  console.log(`Tools: ${tools.map((tool) => tool.name).join(', ')}`);

  const found = await client.callTool({
    name: 'search_files',
    arguments: { query: 'How many days can I work from home?', limit: 1 },
  });
  if (found.isError) throw new Error(JSON.stringify(found.content));
  const { results } = found.structuredContent as {
    results: { file_name: string; location: { label: string }; text: string }[];
  };
  for (const hit of results)
    console.log(`Found in "${hit.file_name}", ${hit.location.label}:\n  ${hit.text}`);
} finally {
  await client.close();
}

// 4. The user deletes the file. Only delete what this run added.
if (result === 'added') {
  await api(`/api/files/${file.id}`, { method: 'DELETE' });
  console.log('Deleted');
}
