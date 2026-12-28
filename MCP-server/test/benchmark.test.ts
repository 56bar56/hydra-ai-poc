import { execFile, spawn } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { Client } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BenchmarkResult } from '../bench/report.ts';
import { PostgresStore } from '../src/stores/postgres-store.ts';
import { tempFolder } from './helpers/app.ts';
import { createDatabase } from './helpers/database.ts';

const MAIN = join(import.meta.dirname, '../bench/main.ts');

describe('the benchmark command', () => {
  let folder: Awaited<ReturnType<typeof tempFolder>>;
  let library: Awaited<ReturnType<typeof createDatabase>>;
  beforeEach(async () => {
    folder = await tempFolder();
    library = await createDatabase();
  });
  afterEach(async () => {
    await library.drop();
    await folder.remove();
  });

  const run = (...args: string[]) =>
    promisify(execFile)(process.execPath, [MAIN, ...args], {
      env: { ...process.env, TEST_DATABASE_URL: library.url },
    });
  const readLibrary = async () => {
    const client = new Client({ connectionString: library.url });
    await client.connect();
    const tables = await client.query(`SELECT relname, relfilenode FROM pg_class ORDER BY relname`);
    const databases = await client.query<{ datname: string }>('SELECT datname FROM pg_database');
    const chunks = await client.query('SELECT count(*) FROM chunks');
    await client.end();
    return { tables: tables.rows, chunks: chunks.rows, databases: databases.rows.map((row) => row.datname) };
  };

  it('measures every search, saves the result, and leaves the library in the same PostgreSQL alone', async () => {
    const store = await PostgresStore.open({ databaseUrl: library.url, embeddingModel: 'real' });
    try {
      // The store stays open, as with a running server.
      const before = await readLibrary();
      const { stdout, stderr } = await run('--sizes', '1000', '--rounds', '1', '--out', folder.path);
      const after = await readLibrary();
      expect(after.tables).toEqual(before.tables);
      expect(after.chunks).toEqual(before.chunks);
      const name = /bench_\w+/.exec(stderr)?.[0];
      expect(name).toBeDefined();
      expect(after.databases).not.toContain(name);

      expect(stdout).toContain('| 1,000');
      const [saved] = await readdir(folder.path);
      const result = JSON.parse(await readFile(join(folder.path, saved!), 'utf8')) as BenchmarkResult;
      expect(result.commit).toMatch(/^[0-9a-f]{7,}/);
      expect(result.versions.postgres).toMatch(/^\d+/);
      expect(result.versions.pgvector).toMatch(/^\d+/);
      expect(result.settings).toHaveProperty('shared_buffers');
      expect(result.sizes.map(({ chunks }) => chunks)).toEqual([1000]);
      const times = Object.values(result.sizes[0]!.times);
      expect(times).toHaveLength(5);
      for (const { median, p95 } of times) {
        expect(median).toBeGreaterThan(0);
        expect(p95).toBeGreaterThanOrEqual(median);
      }

      const path = join(folder.path, saved!);
      expect((await run('--compare', path, path)).stdout).toContain('(0%)');
    } finally {
      await store.close();
    }
  });

  it('gives no result when the computer slept, because the times would be wrong', async () => {
    const child = spawn(process.execPath, [MAIN, '--sizes', '1000', '--rounds', '1', '--out', folder.path], {
      env: { ...process.env, TEST_DATABASE_URL: library.url },
    });
    let stderr = '';
    const pause = new Promise<void>((resolve) => {
      child.stderr.on('data', (data) => {
        stderr += data;
        if (String(data).includes('Adding documents')) resolve();
      });
    });
    const exit = new Promise((resolve) => child.on('exit', resolve));
    await pause;
    child.kill('SIGSTOP'); // stands for a computer that sleeps
    await sleep(4000);
    child.kill('SIGCONT');
    expect(await exit).toBe(1);
    expect(stderr).toMatch(/paused for \d+ seconds/);
    expect(await readdir(folder.path)).toEqual([]);
  });

  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)(
    'deletes its database when stopped by %s',
    async (signal) => {
      const child = spawn(process.execPath, [MAIN, '--sizes', '5000', '--out', folder.path], {
        env: { ...process.env, TEST_DATABASE_URL: library.url },
      });
      let stderr = '';
      const filling = new Promise<void>((resolve) => {
        child.stderr.on('data', (data) => {
          stderr += data;
          if (String(data).includes('Adding documents')) resolve();
        });
      });
      const exit = new Promise((resolve) => child.on('exit', resolve));
      await filling;
      await sleep(500); // in the middle of adding documents
      child.kill(signal);
      expect(await exit).toBe(130);
      expect(stderr).not.toMatch(/error|terminat/i);
      const client = new Client({ connectionString: library.url });
      await client.connect();
      const { rows } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
        /bench_\w+/.exec(stderr)?.[0],
      ]);
      await client.end();
      expect(rows).toEqual([]);
    },
  );

  it('says what is wrong with an argument or a file, without a stack trace', async () => {
    await expect(run('--sizes', '1500')).rejects.toMatchObject({ code: 1, stderr: /^1500 .*1000\.\n$/ });
    const broken = join(folder.path, 'broken.json');
    await writeFile(broken, '{}');
    await expect(run('--compare', broken, broken)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('broken.json'),
    });
  });
});
