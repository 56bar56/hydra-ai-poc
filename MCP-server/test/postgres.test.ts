import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { Client as DatabaseClient } from 'pg';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FileRecord } from '../src/library/types.ts';
import { SCHEMA_UPDATES, updateSchema } from '../src/stores/postgres-schema.ts';
import { PostgresStore } from '../src/stores/postgres-store.ts';
import { FakeEmbedder, startApp, tempFolder, TOKEN, type TestApp } from './helpers/app.ts';
import { createDatabase } from './helpers/database.ts';
import { makePdf } from './helpers/pdf.ts';

type Database = Awaited<ReturnType<typeof createDatabase>>;

describe('a library on PostgreSQL', () => {
  let database: Database;
  let app: TestApp;
  beforeAll(async () => {
    database = await createDatabase();
    app = await startApp({ store: 'postgres' }, new FakeEmbedder(), database.url);
  });
  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });

  const search = async (query: string) => (await app.tool('search_files', { query })).data.results;

  it('adds, searches, reads and deletes a document through the API', async () => {
    const file = await app.addUpload('fruit.pdf', makePdf(['All about apples', 'All about bananas']));
    expect(file).toMatchObject({ status: 'ready', name: 'fruit.pdf', type: 'pdf' });
    expect((await app.api('/api/files')).body).toMatchObject({ total: 1, files: [{ id: file.id }] });

    const [hit] = (await app.api('/api/search?q=bananas')).body;
    expect(hit.text).toContain('bananas');
    expect(hit).toMatchObject({ documentId: file.id, location: { kind: 'page', value: '2' } });
    expect((await app.api(`/api/files/${file.id}/content`)).body.text).toContain('apples');

    expect((await app.api(`/api/files/${file.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await app.api(`/api/files/${file.id}`)).status).toBe(404);
    expect((await app.api('/api/search?q=bananas')).body).toEqual([]);
  });

  it('adds, searches, reads, replaces and deletes a document through the MCP tools', async () => {
    const save = (text: string, overwrite: boolean) =>
      app.tool('save_text', { name: 'נוהל.md', text, overwrite });
    const { data: saved } = await save('# חופשה\nוהנוהל החדש בתוקף', false);
    expect(saved).toMatchObject({ result: 'added', file: { status: 'ready' } });
    const id = saved.file.id;

    const [hit] = await search('נוהל');
    expect(hit).toMatchObject({ file_id: id, location: { headings: ['חופשה'], from_line: 1, to_line: 2 } });
    expect(await app.readAll(id)).toBe('# חופשה\nוהנוהל החדש בתוקף');

    expect((await save('תקציב בלבד', true)).data).toMatchObject({ result: 'updated', file: { id } });
    expect(await app.readAll(id)).toBe('תקציב בלבד');
    expect((await search('נוהל')).map((found: { text: string }) => found.text)).toEqual(['תקציב בלבד']);

    expect((await app.tool('delete_file', { file_id: id })).data.deleted).toBe(true);
    expect((await app.tool('list_files')).data.total).toBe(0);
    expect(await search('תקציב')).toEqual([]);
  });

  it('accepts text with characters that PostgreSQL cannot store', async () => {
    const text = 'before\0after \ud800 end';
    const file = await app.addUpload('damaged.txt', Buffer.from(`\ufeff${text}`, 'utf16le'));
    expect(file).toMatchObject({ status: 'ready', error: null });
    expect(await app.readAll(file.id)).toBe('before\ufffdafter \ufffd end');
  });

  it('replaces a document in a collection, and searches only the chosen documents', async () => {
    const { id } = await app.addUpload('plan.md', 'the old plan');
    const other = await app.addUpload('other.md', 'the other plan');
    const send = (method: string, path: string, body: unknown) =>
      fetch(app.url + path, {
        method,
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      });
    const created = await send('POST', '/api/collections', { name: 'Plans \0 2027' });
    expect(created.status).toBe(201);
    const collection = (await created.json()) as { id: string };
    const chosen = await send('PUT', `/api/documents/${id}/collections`, { collectionIds: [collection.id] });
    expect(chosen.status).toBe(204);

    const form = new FormData();
    form.append('file', new Blob(['the new plan']), 'plan v2.md');
    await app.api(`/api/documents/${id}/replacement`, { method: 'POST', body: form });
    await expect
      .poll(async () => (await app.api('/api/documents')).body)
      .toContainEqual(expect.objectContaining({ id, name: 'plan v2.md', version: 2, replacement: null }));
    expect((await app.api('/api/collections')).body).toMatchObject([{ documentIds: [id] }]);
    const { data } = await app.tool('search_files', { query: 'plan', file_ids: [id] });
    expect(data.results.map((hit: { text: string }) => hit.text)).toEqual(['the new plan']);

    for (const file of [id, other.id]) await app.api(`/api/files/${file}`, { method: 'DELETE' });
    expect((await app.api('/api/collections')).body).toMatchObject([{ documentIds: [] }]);
  });

  it('answers with "not found" for an ID that is not a UUID', async () => {
    expect((await app.api('/api/files/abc')).body.error.code).toBe('FILE_NOT_FOUND');
  });
});

describe('the schema', () => {
  let database: Database;
  beforeEach(async () => {
    database = await createDatabase();
  });
  afterEach(() => database.drop());

  const file: FileRecord = {
    id: 'd0c5f0c4-9d5b-4b52-8a39-0a6a3b1f2c11',
    name: 'נוהל.pdf',
    type: 'pdf',
    origin: 'upload',
    sourcePath: null,
    sizeBytes: 3_000_000_000,
    sha256: 'abc',
    status: 'ready',
    progress: null,
    error: null,
    warnings: [],
    version: 1,
    versionCreatedAt: '2026-01-01T00:00:00.123Z',
    replacement: null,
    createdAt: '2026-01-01T00:00:00.123Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  };
  const location = { kind: 'page' as const, page: 3 };
  const embedding = new Array<number>(1024).fill(0.5);
  const chunk = { id: 'c1', fileId: file.id, position: 0, text: 'נוהל', searchText: 'נוהל', location };

  const open = (updates?: readonly string[]) =>
    PostgresStore.open({ databaseUrl: database.url, embeddingModel: 'test', updates });
  /** Opens the database, does something, and closes it. */
  const withStore = async <T>(updates: readonly string[], action: (store: PostgresStore) => Promise<T>) => {
    const store = await open(updates);
    try {
      return await action(store);
    } finally {
      await store.close();
    }
  };
  const addFile = () =>
    withStore(SCHEMA_UPDATES, async (store) => {
      await store.createFile(file);
      await store.commitContent(file, {
        sections: [{ text: 'נוהל', location }],
        chunks: [{ ...chunk, embedding }],
        embeddingModel: 'test',
      });
    });
  const expectFile = (updates: readonly string[]) =>
    withStore(updates, async (store) => {
      expect(await store.getFile(file.id)).toEqual(file);
      expect(await store.getSections(file.id)).toEqual([{ text: 'נוהל', location }]);
      const hits = [{ chunk, fileName: file.name }];
      expect(await store.searchByWords(['נוהל'], 5)).toEqual(hits);
      expect(await store.searchByMeaning(embedding, 5)).toEqual(hits);
    });

  it('is emptied by the command in the README', async () => {
    await (await open()).close();
    const readme = await readFile(join(import.meta.dirname, '../README.md'), 'utf8');
    const command = /psql -U library -c "(DROP TABLE [^"]+)"/.exec(readme)?.[1];
    const client = new DatabaseClient({ connectionString: database.url });
    await client.connect();
    try {
      await client.query(command!);
      const { rows } = await client.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`);
      expect(rows).toEqual([]);
    } finally {
      await client.end();
    }
  });

  it('is updated on start without losing data', async () => {
    await addFile();
    // Fails if it runs twice, and stands for the next real update.
    const newer = [...SCHEMA_UPDATES, 'ALTER TABLE files ADD COLUMN note text'];
    await expectFile(newer);
    await expectFile(newer);
  });

  it('is updated from version 1, from before collections and document versions', async () => {
    const client = new DatabaseClient({ connectionString: database.url });
    await client.connect();
    try {
      await updateSchema(client, SCHEMA_UPDATES.slice(0, 1));
      await client.query(
        `INSERT INTO files (id, name, type, origin, size_bytes, sha256, status, warnings, created_at, updated_at)
         VALUES ($1, $2, 'pdf', 'upload', $3, 'abc', 'ready', '[]', $4, $5)`,
        [file.id, file.name, file.sizeBytes, file.createdAt, file.updatedAt],
      );
      const page = '{"kind":"page","page":3}';
      await client.query(`INSERT INTO sections VALUES ($1, 0, 'נוהל', '${page}')`, [file.id]);
      await client.query(`INSERT INTO chunks VALUES ('c1', $1, 0, 'נוהל', 'נוהל', '{נוהל}', '${page}', $2)`, [
        file.id,
        JSON.stringify(embedding),
      ]);
    } finally {
      await client.end();
    }
    await expectFile(SCHEMA_UPDATES);
  });

  it('reads warnings from before they had a code', async () => {
    await withStore(SCHEMA_UPDATES, (store) => store.createFile(file));
    const client = new DatabaseClient({ connectionString: database.url });
    await client.connect();
    try {
      await client.query(`UPDATE files SET warnings = '["An old note"]'`);
    } finally {
      await client.end();
    }
    await withStore(SCHEMA_UPDATES, async (store) => {
      expect((await store.getFile(file.id))!.warnings).toEqual([
        { code: 'OTHER', message: 'An old note', count: 1, locations: [] },
      ]);
    });
  });

  it('lists the same words after an update as for new documents, and no words of deleted ones', async () => {
    const texts = ['נוהל והנוהל נוהל', 'hr נוהל', '...', 'x'.repeat(1800)];
    const content = {
      sections: [],
      chunks: texts.map((text, position) => ({
        ...chunk,
        id: `${position}`,
        position,
        text,
        searchText: text,
        embedding,
      })),
      embeddingModel: 'test',
    };
    const client = new DatabaseClient({ connectionString: database.url });
    await client.connect();
    const readWords = async () => {
      const words = await client.query('SELECT * FROM words ORDER BY key');
      const chunks = await client.query(
        `SELECT position, ARRAY(SELECT unnest(keys) AS key ORDER BY key) AS keys
         FROM chunk_words ORDER BY file, position`,
      );
      return { words: words.rows, chunks: chunks.rows };
    };
    try {
      // The words as version 2 kept them.
      await updateSchema(client, SCHEMA_UPDATES.slice(0, 2));
      await client.query(
        `INSERT INTO files (id, name, type, origin, size_bytes, sha256, status, warnings, version_created_at, created_at, updated_at)
         VALUES ($1, 'old.pdf', 'pdf', 'upload', 1, 'abc', 'ready', '[]', now(), now(), now())`,
        [file.id],
      );
      await client.query(
        `INSERT INTO chunks (id, file_id, position, text, search_text, words, location, embedding)
         SELECT position, $1, position, text, text, CASE text WHEN '...' THEN '{}' ELSE string_to_array(text, ' ') END, '{}', $3
         FROM unnest($2::text[]) WITH ORDINALITY AS old (text, number), LATERAL (SELECT number - 1 AS position)`,
        [file.id, texts, JSON.stringify(embedding)],
      );
      await withStore(SCHEMA_UPDATES, async (store) => {
        const updated = await readWords();
        expect(updated.chunks.map(({ keys }) => keys.length)).toEqual([3, 2, 0, 1]);
        expect(
          updated.words.map(({ word, chunk_count }) => `${word.slice(0, 5)} ${chunk_count}`).sort(),
        ).toEqual(['hr 1', 'xxxxx 1', 'והנוה 1', 'נוהל 1', 'נוהל 2'].sort());
        await store.commitContent(file, content);
        expect(await readWords()).toEqual(updated);

        const other = { ...file, id: 'other' };
        await store.createFile(other);
        await store.commitContent(other, {
          ...content,
          chunks: content.chunks.map((part) => ({ ...part, id: `other ${part.id}`, fileId: 'other' })),
        });
        await store.deleteFile('other');
        expect(await readWords()).toEqual(updated);
        await store.deleteFile(file.id);
        expect(await readWords()).toEqual({ words: [], chunks: [] });
      });
    } finally {
      await client.end();
    }
  });

  it('stays as it was when an update fails', async () => {
    await addFile();
    const broken = [...SCHEMA_UPDATES, 'DELETE FROM files; SELECT 1 / 0'];
    await expect(open(broken)).rejects.toThrow('division by zero');
    await expectFile(SCHEMA_UPDATES);
  });

  it('stays as it was when the embedding model is refused', async () => {
    await addFile();
    const updates = [...SCHEMA_UPDATES, 'ALTER TABLE files ADD COLUMN note text'];
    const options = { databaseUrl: database.url, embeddingModel: 'other', updates };
    await expect(PostgresStore.open(options)).rejects.toThrow('"other"');
    await expectFile(SCHEMA_UPDATES); // an updated schema would be too new
  });

  // Vitest also fails the run if the lost connection raises an error that nobody handles.
  it('keeps the old content and stays usable when the connection is lost during a replacement', async () => {
    await addFile();
    const other = new DatabaseClient({ connectionString: database.url });
    await other.connect();
    try {
      await withStore(SCHEMA_UPDATES, async (store) => {
        await other.query('BEGIN; SELECT * FROM files FOR UPDATE'); // makes the replacement wait
        const replacement = store.commitContent(
          { ...file, name: 'new.pdf' },
          { sections: [], chunks: [], embeddingModel: 'test' },
        );
        const lost = expect(replacement).rejects.toThrow();
        const waiting = `FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        const countWaiting = async () => {
          await other.query('SELECT pg_stat_clear_snapshot()'); // a transaction sees old activity otherwise
          return (await other.query(`SELECT 1 ${waiting}`)).rowCount;
        };
        await expect.poll(countWaiting).toBe(1);
        await other.query(`SELECT pg_terminate_backend(pid) ${waiting}`);
        await lost;
        await other.query('ROLLBACK');
        expect(await store.getFile(file.id)).toEqual(file);
      });
    } finally {
      await other.end();
    }
    await expectFile(SCHEMA_UPDATES);
  });

  it('is refused when it is newer than the server', async () => {
    await withStore([...SCHEMA_UPDATES, 'SELECT 1'], async () => undefined);
    await expect(open()).rejects.toThrow(/Update the server/);
  });
});

describe('the started program', () => {
  const MAIN = join(import.meta.dirname, '../dist/main.js');
  let folder: Awaited<ReturnType<typeof tempFolder>>;
  let config: string;
  beforeAll(async () => {
    folder = await tempFolder();
    config = join(folder.path, 'config.json');
    await writeFile(config, JSON.stringify({ store: 'postgres', filesFolder: 'files' }));
  });
  afterAll(() => folder.remove());

  it('uses the database in LIBRARY_DATABASE_URL', async () => {
    const database = await createDatabase();
    try {
      const client = new Client({ name: 'test', version: '1.0.0' });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [MAIN, '--stdio'],
          env: { LIBRARY_CONFIG: config, LIBRARY_DATABASE_URL: database.url },
          stderr: 'ignore',
        }),
      );
      const result = await client.callTool({ name: 'list_files', arguments: {} });
      await client.close();
      expect(result.structuredContent).toMatchObject({ files: [], total: 0 });
    } finally {
      await database.drop();
    }
  });

  it('says which setting is missing', async () => {
    const { LIBRARY_DATABASE_URL: _, ...env } = process.env;
    const child = spawn(process.execPath, [MAIN, '--stdio'], { env: { ...env, LIBRARY_CONFIG: config } });
    let stderr = '';
    child.stderr.on('data', (data) => (stderr += data));
    expect(await new Promise((resolve) => child.on('exit', resolve))).toBe(1);
    expect(stderr).toContain('LIBRARY_DATABASE_URL');
  });
});
