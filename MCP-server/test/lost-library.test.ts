import { Client as DatabaseClient } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEmbedder, startApp, type TestApp } from './helpers/app.ts';
import { createDatabase } from './helpers/database.ts';

type Database = Awaited<ReturnType<typeof createDatabase>>;

describe('a server that loses its PostgreSQL library', () => {
  let database: Database;
  let embedder: FakeEmbedder;
  let app: TestApp;
  /** Stands for another server, and has its own connection. */
  let rival: DatabaseClient;
  beforeEach(async () => {
    database = await createDatabase();
    embedder = new FakeEmbedder();
    app = await startApp({ store: 'postgres' }, embedder, database.url);
    rival = new DatabaseClient({ connectionString: database.url });
    rival.on('error', () => undefined);
    await rival.connect();
  });
  afterEach(async () => {
    await app.close();
    await rival.end();
    await database.drop();
  });

  const HOLDERS = `FROM pg_locks WHERE locktype = 'advisory' AND granted
    AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;

  const breakAllConnections = () =>
    rival.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid()`);

  /** Breaks the server's connections, and takes the library before the server can take it back. */
  const takeOver = async () => {
    const { rows } = await rival.query(`SELECT (classid::bigint << 32) | objid::bigint AS key ${HOLDERS}`);
    expect(rows).toHaveLength(1);
    const breaker = new DatabaseClient({ connectionString: database.url });
    await breaker.connect();
    const taken = rival.query('SELECT pg_advisory_lock($1)', [rows[0].key]); // waits until the server loses it
    await breaker.query(`SELECT pg_terminate_backend(pid) ${HOLDERS}`);
    await breaker.end();
    await taken;
  };
  const giveBack = () => rival.query('SELECT pg_advisory_unlock_all()');

  it('carries on by itself after a short break', async () => {
    const release = embedder.pause();
    const { body } = await app.upload('long.md', 'a long document');
    await breakAllConnections();
    release();
    expect((await app.addUpload('new.md', 'a new document')).status).toBe('ready');
    expect((await app.waitFor(body.file.id)).status).toBe('ready');
    expect((await rival.query(`SELECT 1 ${HOLDERS}`)).rowCount).toBe(1);
  });

  it('changes nothing until it has the library again', async () => {
    const { id } = await app.addUpload('plan.md', 'the plan');
    const release = embedder.pause();
    const { body } = await app.upload('long.md', 'a long document');
    await expect
      .poll(async () => (await app.api(`/api/files/${body.file.id}`)).body.progress.stage)
      .toBe('embedding');
    await takeOver();
    release();
    const everything = async () =>
      (await rival.query('SELECT f.*, (SELECT count(*) FROM chunks) AS chunks FROM files f ORDER BY added'))
        .rows;
    const before = await everything();

    const [upload, removal, saved] = await Promise.all([
      app.upload('new.md', 'a new document'),
      app.api(`/api/files/${id}`, { method: 'DELETE' }),
      app.tool('save_text', { name: 'note.md', text: 'a note' }),
    ]);
    for (const { status, body } of [upload, removal]) {
      expect(status).toBe(503);
      expect(body.error.code).toBe('LIBRARY_UNAVAILABLE');
    }
    expect(saved.error).toContain('LIBRARY_UNAVAILABLE');
    expect(await everything()).toEqual(before);
    expect((await app.tool('search_files', { query: 'plan' })).data.results).toHaveLength(1); // reading works

    await giveBack();
    expect((await app.waitFor(body.file.id)).status).toBe('ready');
    expect((await app.addUpload('new.md', 'a new document')).status).toBe('ready');
  });

  it('does not overwrite what another server did to a document in the meantime', async () => {
    const release = embedder.pause();
    const { body } = await app.upload('long.md', 'a long document');
    const id = body.file.id;
    await takeOver();
    await rival.query(`UPDATE files SET name = 'theirs.md', sha256 = 'theirs', status = 'ready'`);
    await giveBack();
    release();
    expect((await app.addUpload('new.md', 'a new document')).status).toBe('ready');
    expect((await app.api(`/api/files/${id}`)).body).toMatchObject({ name: 'theirs.md', status: 'ready' });
    expect((await rival.query('SELECT 1 FROM chunks WHERE file_id = $1', [id])).rowCount).toBe(0);
    expect((await rival.query('SELECT replacement FROM files WHERE id = $1', [id])).rows[0].replacement).toBe(
      null,
    );
  });

  it('does not take the library back when it now has another embedding model', async () => {
    await app.addUpload('plan.md', 'the plan');
    await takeOver();
    await rival.query(`UPDATE files SET embedding_model = 'other-model'`);
    await giveBack();
    expect((await app.upload('new.md', 'a new document')).body.error?.code).toBe('LIBRARY_UNAVAILABLE');
    expect((await rival.query(`SELECT 1 FROM files WHERE name = 'new.md'`)).rowCount).toBe(0);
  });

  it('finishes a document whose replacement was refused in the meantime', async () => {
    const release = embedder.pause();
    const { body } = await app.upload('long.md', 'a long document');
    await takeOver();
    const form = new FormData();
    form.append('file', new Blob(['another document']), 'long v2.md');
    const replacement = await app.api(`/api/documents/${body.file.id}/replacement`, {
      method: 'POST',
      body: form,
    });
    expect(replacement.status).toBe(503);
    await giveBack();
    release();
    expect(await app.waitFor(body.file.id)).toMatchObject({ name: 'long.md', status: 'ready' });
  });

  it('indexes a document again when its upload is repeated and nothing was indexing it', async () => {
    const { id } = await app.addUpload('plan.md', 'the plan');
    // As if the connection broke after the document was saved, but before its indexing started.
    await rival.query(`UPDATE files SET status = 'processing'`);
    expect(await app.addUpload('plan.md', 'the plan')).toMatchObject({ id, status: 'ready' });
  });

  it('does not compare vectors from another embedding model', async () => {
    await app.addUpload('plan.md', 'the plan');
    const find = async () => (await app.tool('search_files', { query: 'planet' })).data.results;
    expect(await find()).toHaveLength(1); // by meaning, because no word matches
    await takeOver();
    await rival.query(`UPDATE files SET embedding_model = 'other-model'`);
    expect(await find()).toEqual([]);
  });

  it('can still be stopped', async () => {
    embedder.pause();
    const { body } = await app.upload('long.md', 'a long document');
    await takeOver();
    await app.close();
    app = await startApp(); // for afterEach
    expect((await rival.query('SELECT status FROM files WHERE id = $1', [body.file.id])).rows).toEqual([
      { status: 'processing' },
    ]);
  });
});
