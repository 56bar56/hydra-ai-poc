import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.ts';
import { startApp, tempFolder, TOKEN, type TestApp } from './helpers/app.ts';

const MAIN = join(import.meta.dirname, '../dist/main.js');
const TOOLS = [
  'add_file',
  'delete_file',
  'list_files',
  'ocr_image',
  'read_file',
  'save_text',
  'search_files',
];

describe('HTTP mode', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await startApp({ allowedOrigins: ['http://localhost:5173'], allowedHosts: ['mcp-server'] });
  });
  afterAll(() => app.close());

  /** fetch does not allow setting Host. */
  const raw = (path: string, headers: Record<string, string>) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const outgoing = request(app.url + path, { headers }, (response) => {
        let body = '';
        response.on('data', (data) => (body += data));
        response.on('end', () => resolve({ status: response.statusCode!, body }));
      });
      outgoing.on('error', reject).end();
    });

  it('lists an empty library through the API and MCP', async () => {
    expect(await app.api('/api/files')).toEqual({
      status: 200,
      body: { files: [], total: 0, page: 1, next_page: null },
    });
    expect((await app.client.listTools()).tools.map((tool) => tool.name).sort()).toEqual(TOOLS);
    expect((await app.tool('list_files')).data.files).toEqual([]);
  });

  it('describes ocr_image as a read-only closed-world tool with the expected inputs', async () => {
    const tools = (await app.client.listTools()).tools;
    const tool = tools.find((candidate) => candidate.name === 'ocr_image');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    const schema = tool?.inputSchema as { properties?: Record<string, unknown> };
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual(['image', 'languages', 'path']);
  });

  it.each(['/api/files', '/API/files', '/mcp', '/MCP', '/api/files/', '//api/files'])(
    'needs the token for %s',
    async (path) => {
      const wrong = { authorization: 'Bearer wrong' };
      for (const headers of [{}, wrong]) {
        const response = await fetch(app.url + path, { headers });
        expect([401, 404]).toContain(response.status);
        expect(await response.text()).not.toContain('"files"');
      }
    },
  );

  it('does not let an MCP client connect without the token', async () => {
    const client = new Client({ name: 'stranger', version: '1.0.0' });
    await expect(
      client.connect(new StreamableHTTPClientTransport(new URL(`${app.url}/mcp`))),
    ).rejects.toThrow();
  });

  it.each(['/api/files', '/mcp', '/docs'])('rejects unknown Host and Origin headers on %s', async (path) => {
    const authorization = `Bearer ${TOKEN}`;
    expect((await raw(path, { authorization, host: 'evil.example' })).body).toContain('HOST_NOT_ALLOWED');
    expect((await raw(path, { authorization, origin: 'https://evil.example' })).body).toContain(
      'ORIGIN_NOT_ALLOWED',
    );
    expect((await raw(path, { authorization, origin: 'null' })).status).toBe(403);
  });

  it('accepts the configured host names', async () => {
    const authorization = `Bearer ${TOKEN}`;
    expect((await raw('/api/files', { authorization, host: 'mcp-server:3717' })).status).toBe(200);
    expect((await raw('/api/files', { authorization, host: 'mcp-server.evil.example' })).status).toBe(403);
  });

  it('lets the configured harness website call the API', async () => {
    const origin = 'http://localhost:5173';
    const preflight = await fetch(`${app.url}/api/files`, {
      method: 'OPTIONS',
      headers: {
        origin,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(origin);
    const response = await fetch(`${app.url}/api/files`, {
      headers: { origin, authorization: `Bearer ${TOKEN}` },
    });
    expect(response.status).toBe(200);
  });

  it('listens on this computer only', async () => {
    const outside = Object.values(networkInterfaces())
      .flat()
      .find((address) => address && !address.internal && address.family === 'IPv4');
    if (!outside) return;
    const port = new URL(app.url).port;
    await expect(
      fetch(`http://${outside.address}:${port}/docs`, { signal: AbortSignal.timeout(3000) }),
    ).rejects.toThrow();
  });

  it('serves API docs that describe every route', async () => {
    expect((await fetch(`${app.url}/docs`)).status).toBe(200);
    const docs = (await (await fetch(`${app.url}/docs-json`)).json()) as { paths: object };
    expect(Object.keys(docs.paths).sort()).toEqual([
      '/api/collections',
      '/api/collections/{id}',
      '/api/documents',
      '/api/documents/{id}',
      '/api/documents/{id}/collections',
      '/api/documents/{id}/content',
      '/api/documents/{id}/passages',
      '/api/documents/{id}/replacement',
      '/api/documents/{id}/retry',
      '/api/feedback',
      '/api/feedback/{id}',
      '/api/files',
      '/api/files/{id}',
      '/api/files/{id}/content',
      '/api/logout',
      '/api/me',
      '/api/search',
      '/api/storage',
    ]);
  });

  it('explains wrong input', async () => {
    expect((await app.api('/api/files?page=0')).body.error.code).toBe('INVALID_INPUT');
    expect((await app.api('/api/nothing')).body.error.code).toBe('ROUTE_NOT_FOUND');
    expect((await app.tool('list_files', { page: 0 })).error).toMatch(/page/);
  });
});

describe('the started program', () => {
  // Away from this folder, where a developer may have a library.config.json.
  let folder: Awaited<ReturnType<typeof tempFolder>>;
  let cwd: string;
  beforeAll(async () => {
    folder = await tempFolder();
    cwd = folder.path;
    await writeFile(join(cwd, 'library.config.json'), JSON.stringify({ store: 'memory' }));
  });
  afterAll(() => folder.remove());

  it('refuses HTTP mode without a token', async () => {
    const { LIBRARY_API_TOKEN: _, ...env } = process.env;
    const child = spawn(process.execPath, [MAIN], { cwd, env });
    let stderr = '';
    child.stderr.on('data', (data) => (stderr += data));
    expect(await new Promise((resolve) => child.on('exit', resolve))).toBe(1);
    expect(stderr).toContain('LIBRARY_API_TOKEN');
  });

  it('says when the port is taken', async () => {
    const app = await startApp();
    try {
      const config = join(folder.path, 'config.json');
      await writeFile(config, JSON.stringify({ store: 'memory', port: Number(new URL(app.url).port) }));
      const env = { ...process.env, LIBRARY_API_TOKEN: TOKEN, LIBRARY_CONFIG: config };
      const child = spawn(process.execPath, [MAIN], { env });
      let stderr = '';
      child.stderr.on('data', (data) => (stderr += data));
      expect(await new Promise((resolve) => child.on('exit', resolve))).toBe(1);
      expect(stderr).toContain('is used by another program');
    } finally {
      await app.close();
    }
  });

  it('writes only MCP messages to stdout in stdio mode', async () => {
    const child = spawn(process.execPath, [MAIN, '--stdio'], {
      cwd,
      env: { ...process.env, NEST_LOG_LEVEL: 'log' },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => (stdout += data));
    child.stderr.on('data', (data) => (stderr += data));
    const params = {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    };
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params })}\n`);
    await expect.poll(() => stdout, { timeout: 15_000 }).toContain('"id":1');
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
    await expect.poll(() => stdout, { timeout: 15_000 }).toContain('"id":2');
    child.stdin.end();
    expect(await new Promise((resolve) => child.on('exit', resolve))).toBe(0);

    const messages = stdout
      .trim()
      .split('\n')
      .map(
        (line) =>
          JSON.parse(line) as {
            jsonrpc?: string;
            id?: number;
            result?: { tools?: { name: string }[] };
          },
      );
    for (const message of messages) expect(message.jsonrpc).toBe('2.0');
    const tools = messages.find((message) => message.id === 2)?.result?.tools ?? [];
    expect(tools.map((tool) => tool.name).sort()).toEqual(TOOLS);
    expect(tools.map((tool) => tool.name)).toContain('ocr_image');
    expect(stderr).toContain('Nest'); // the startup logs exist, on stderr
  });

  it('serves the same tools over stdio', async () => {
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [MAIN, '--stdio'],
        cwd,
        stderr: 'ignore',
      }),
    );
    try {
      expect((await client.listTools()).tools.map((tool) => tool.name).sort()).toEqual(TOOLS);
      const result = await client.callTool({ name: 'list_files', arguments: {} });
      expect(result.structuredContent).toMatchObject({ files: [], total: 0 });
    } finally {
      await client.close();
    }
  });
});

describe('config', () => {
  it('sends file text only to this computer', () => {
    for (const ollamaUrl of [
      'https://ollama.example',
      'http://127.0.0.1.evil.example',
      'http://192.168.1.5:11434',
      'http://3232235781:11434', // 192.168.1.5 as one number
      'http://[fd00::1]:11434',
    ]) {
      expect(() => parseConfig({ ollamaUrl })).toThrow(/on this computer/);
    }
    for (const ollamaUrl of ['http://localhost:11434', 'http://ollama:11434']) {
      expect(parseConfig({ ollamaUrl }).ollamaUrl).toBe(ollamaUrl);
    }
    expect(parseConfig({}).host).toBe('127.0.0.1');
  });

  it('rejects settings it does not know', () => {
    expect(() => parseConfig({ alowedFolders: [] })).toThrow(/alowedFolders/);
  });
});
