import 'reflect-metadata';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { parseConfig } from '../../src/config.ts';
import { createHttpApp } from '../../src/http.ts';
import type { Embedder } from '../../src/library/embedder.ts';
import { LibraryError } from '../../src/library/errors.ts';
import { Library } from '../../src/library/library.ts';
import type { Access } from '../../src/login.ts';
import type { OcrEngine } from '../../src/ocr/types.ts';
import type { presentFile, presentHits, presentPage } from '../../src/present.ts';
import { FakeOcrEngine } from './ocr.ts';

export const TOKEN = 'test-token-0123456789';
export type FileView = ReturnType<typeof presentFile>;
export type PageView = ReturnType<typeof presentPage>;
export type HitsView = ReturnType<typeof presentHits>;

/** Texts that share letters get similar vectors. Enough to test everything except real understanding. */
export class FakeEmbedder implements Embedder {
  readonly model: string;
  isDown = false;
  /** The texts of documents that got a vector, without searches. */
  readonly embedded: string[] = [];
  #gate: Promise<void> = Promise.resolve();

  constructor(model = 'fake') {
    this.model = model;
  }

  /** Makes indexing wait until the returned function is called. */
  pause(): () => void {
    let release!: () => void;
    this.#gate = new Promise((resolve) => (release = resolve));
    return release;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    // Searches pass no signal, and they do not wait.
    if (signal) {
      await Promise.race([
        this.#gate,
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
      ]);
    }
    if (this.isDown) throw new LibraryError('EMBEDDING_UNAVAILABLE', 'Start Ollama');
    if (signal) this.embedded.push(...texts);
    return texts.map(toVector);
  }
}

export function toVector(text: string): number[] {
  const vector = new Array<number>(1024).fill(0.001);
  for (let i = 0; i + 3 <= text.length; i++) {
    let hash = 7;
    for (const char of text.slice(i, i + 3).toLowerCase()) hash = (hash * 31 + char.codePointAt(0)!) % 1024;
    vector[hash]! += 1;
  }
  return vector;
}

export async function startApp(
  config: Record<string, unknown> = {},
  embedder: Embedder = new FakeEmbedder(),
  databaseUrl?: string,
  access: Access = { token: TOKEN },
  /** What the helpers send. With null, no MCP client is connected. */
  token: string | null = TOKEN,
  ocrEngine: OcrEngine = new FakeOcrEngine(),
) {
  // Never the default folder, because it may hold a developer's own library.
  const ownFolder = config.filesFolder ? null : await tempFolder();
  const settings = { store: 'memory', filesFolder: ownFolder?.path, ...config };
  const app = await createHttpApp({
    config: parseConfig(settings),
    access,
    embedder,
    databaseUrl,
    ocrEngine,
  });
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as { port: number };
  const url = `http://127.0.0.1:${port}`;
  const headers = { authorization: `Bearer ${token}` };

  const client = new Client({ name: 'test', version: '1.0.0' });
  if (token) {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers } }),
    );
  }

  const api = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(url + path, { ...init, headers: { ...headers, ...init.headers } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, body: (await response.json()) as any };
  };

  const upload = (name: string, data: string | Uint8Array) => {
    const form = new FormData();
    form.append('file', new Blob([data as string | Uint8Array<ArrayBuffer>]), name);
    return api('/api/files', { method: 'POST', body: form });
  };

  /** Polls like the harness does, until indexing ends. */
  const waitFor = async (id: string): Promise<FileView> => {
    let last: unknown;
    for (let attempt = 0; attempt < 1000; attempt++) {
      const { body } = await api(`/api/files/${id}`);
      if (body.status !== 'processing') return body;
      last = body;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Indexing did not finish: ${JSON.stringify(last)}`);
  };

  const addUpload = async (name: string, data: string | Uint8Array): Promise<FileView> => {
    const { status, body } = await upload(name, data);
    if (status !== 202) throw new Error(`Upload returned ${status}: ${JSON.stringify(body)}`);
    return waitFor(body.file.id);
  };

  /** Calls an MCP tool. Returns its result, or its error text. */
  const tool = async (name: string, args: Record<string, unknown> = {}, options = {}) => {
    const result = await client.callTool({ name, arguments: args }, options);
    const first = (result.content as { type: string; text?: string }[])[0];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { error: result.isError ? (first?.text ?? '') : null, data: result.structuredContent as any };
  };

  const readAll = async (id: string): Promise<string> => {
    let text = '';
    for (let page: number | null = 1; page !== null;) {
      const { data, error } = await tool('read_file', { file_id: id, page });
      if (error) throw new Error(error);
      text += data.text;
      page = data.next_page;
    }
    return text;
  };

  const incomingDir = app.get(Library).incomingDir;
  const filesDir = join(incomingDir, '..');
  return {
    url,
    client,
    api,
    upload,
    addUpload,
    waitFor,
    tool,
    readAll,
    filesDir,
    leftovers: () => readdir(incomingDir),
    workLeftovers: () => readdir(join(filesDir, 'work')).catch(() => []),
    ocrInputLeftovers: () => readdir(join(filesDir, 'ocr-input')).catch(() => []),
    close: async () => {
      await client.close();
      await app.close();
      await ownFolder?.remove();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof startApp>>;

export async function tempFolder(): Promise<{ path: string; remove: () => Promise<void> }> {
  const path = await mkdtemp(join(tmpdir(), 'library-test-'));
  return { path, remove: () => rm(path, { recursive: true, force: true }) };
}
