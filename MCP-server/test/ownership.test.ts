import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeEmbedder, startApp, tempFolder, TOKEN, type TestApp } from './helpers/app.ts';
import { createDatabase } from './helpers/database.ts';

const MAIN = join(import.meta.dirname, '../dist/main.js');
const LIST_FILES = {
  jsonrpc: '2.0',
  id: 2,
  method: 'tools/call',
  params: { name: 'list_files', arguments: {} },
};
const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1.0.0' } },
};

type Mode = 'http' | 'stdio';
type Database = Awaited<ReturnType<typeof createDatabase>>;

describe('starting on a PostgreSQL library', () => {
  let folder: Awaited<ReturnType<typeof tempFolder>>;
  let database: Database;
  let stopAll: (() => Promise<unknown>)[] = [];
  beforeAll(async () => {
    folder = await tempFolder();
  });
  afterAll(() => folder.remove());
  beforeEach(async () => {
    database = await createDatabase();
  });
  afterEach(async () => {
    await Promise.all(stopAll.map((stop) => stop()));
    stopAll = [];
    await database.drop();
  });

  /** Starts the real program, as a user or Claude Code would. */
  const start = async (mode: Mode, settings: Record<string, unknown> = {}) => {
    const config = join(folder.path, `${stopAll.length}.json`);
    await writeFile(config, JSON.stringify({ store: 'postgres', port: 0, ...settings }));
    const child = spawn(process.execPath, [MAIN, ...(mode === 'stdio' ? ['--stdio'] : [])], {
      cwd: folder.path,
      env: {
        ...process.env,
        LIBRARY_CONFIG: config,
        LIBRARY_DATABASE_URL: database.url,
        LIBRARY_API_TOKEN: TOKEN,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => (stdout += data));
    child.stderr.on('data', (data) => (stderr += data));
    const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
    /** The exit code, or a clear failure when the server keeps running. */
    const exitCode = () =>
      Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10_000, 'still running'))]);
    const kill = () => {
      child.kill('SIGKILL');
      return exited;
    };
    stopAll.push(kill);

    let initialized = false;
    /** Fails unless the server answers. */
    const listsFiles = async () => {
      if (mode === 'http') {
        await expect.poll(() => stderr, { timeout: 15_000 }).toContain('Ready.');
        const url = /MCP: (\S+)\/mcp/.exec(stderr)![1]!;
        const response = await fetch(`${url}/api/files`, { headers: { authorization: `Bearer ${TOKEN}` } });
        expect(response.status).toBe(200);
        return;
      }
      stdout = '';
      const messages = initialized
        ? [LIST_FILES]
        : [INITIALIZE, { jsonrpc: '2.0', method: 'notifications/initialized' }, LIST_FILES];
      initialized = true;
      for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`);
      await expect.poll(() => stdout, { timeout: 15_000 }).toContain('"total":0');
    };
    return { exitCode, kill, listsFiles, output: () => ({ stdout, stderr }) };
  };

  it.each<[Mode, Mode]>([
    ['http', 'http'],
    ['http', 'stdio'],
    ['stdio', 'http'],
    ['stdio', 'stdio'],
  ])('refuses while a server in %s mode uses it, in %s mode', async (firstMode, secondMode) => {
    const first = await start(firstMode);
    await first.listsFiles();

    const second = await start(secondMode);
    expect(await second.exitCode()).toBe(1);
    const { stdout, stderr } = second.output();
    expect(stderr).toContain('library is in use');
    expect(stderr).toContain('/mcp');
    expect(stderr).not.toMatch(/^\s+at /m); // a message for a person, not a stack trace
    expect(stdout).toBe('');

    await first.listsFiles();
  });

  it('starts again after a server was killed', async () => {
    const killed = await start('http');
    await killed.listsFiles();
    await killed.kill();
    await (await start('stdio')).listsFiles();
  });

  /** Builds a library with the model "fake", in this process. */
  const buildLibrary = async (action?: (app: TestApp, id: string) => Promise<unknown>) => {
    const app = await startApp({ store: 'postgres' }, new FakeEmbedder(), database.url);
    try {
      const { id, status } = await app.addUpload('plan.md', 'the plan');
      expect(status).toBe('ready');
      await action?.(app, id);
    } finally {
      await app.close();
    }
  };

  it.each<Mode>(['http', 'stdio'])('refuses another embedding model, in %s mode', async (mode) => {
    await buildLibrary();
    const server = await start(mode, { embeddingModel: 'other-model' });
    expect(await server.exitCode()).toBe(1);
    const { stdout, stderr } = server.output();
    expect(stderr).toContain('"fake"');
    expect(stderr).toContain('"other-model"');
    expect(stderr).toContain('"embeddingModel": "fake"'); // the first way to fix it
    expect(stderr).toMatch(/empty the library/i); // the second
    expect(stderr).not.toMatch(/^\s+at /m);
    expect(stdout).toBe('');

    // Refusing changed nothing. "latest" is the version Ollama uses when none is named.
    const app = await startApp({ store: 'postgres' }, new FakeEmbedder('fake:latest'), database.url);
    try {
      expect((await app.tool('search_files', { query: 'plan' })).data.results).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it('accepts any embedding model when the library is empty', async () => {
    await buildLibrary((app, id) => app.api(`/api/files/${id}`, { method: 'DELETE' }));
    await (await start('stdio', { embeddingModel: 'other-model' })).listsFiles();
  });
});
