import { Client as DatabaseClient } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PostgresStore } from '../src/stores/postgres-store.ts';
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
    vi.restoreAllMocks();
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

  /** Takes the library just after the next change checked that this server still has it. */
  const takeOverAfterCheck = () => {
    const whenWritable = PostgresStore.prototype.whenWritable;
    vi.spyOn(PostgresStore.prototype, 'whenWritable').mockImplementationOnce(async function (
      this: PostgresStore,
    ) {
      await whenWritable.call(this);
      await takeOver();
    });
  };

  const read = async (id: string) => (await app.api(`/api/files/${id}`)).body;
  /** Pauses the embedder. `reached` waits until indexing stands still there. */
  const pauseEmbedder = () => {
    const release = embedder.pause();
    const embed = vi.spyOn(embedder, 'embed');
    return {
      release,
      reached: () => expect.poll(() => embed.mock.calls.length, { timeout: 10_000 }).toBe(1),
    };
  };

  const replace = (id: string, name: string, text: string) => {
    const form = new FormData();
    form.append('file', new Blob([text]), name);
    return app.api(`/api/documents/${id}/replacement`, { method: 'POST', body: form });
  };

  it('carries on by itself after a short break', async () => {
    const release = embedder.pause();
    const { body } = await app.upload('long.md', 'a long document');
    await breakAllConnections();
    release();
    // Until the server notices the break, it refuses a change and asks to repeat it.
    const upload = await vi.waitUntil(
      async () => {
        const answer = await app.upload('new.md', 'a new document');
        return answer.status !== 503 && answer;
      },
      { timeout: 10_000 },
    );
    expect(upload.status).toBe(202);
    expect((await app.waitFor(upload.body.file.id)).status).toBe('ready');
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
    expect((await replace(body.file.id, 'long v2.md', 'another document')).status).toBe(503);
    await giveBack();
    release();
    expect(await app.waitFor(body.file.id)).toMatchObject({ name: 'long.md', status: 'ready' });
  });

  // The server notices a lost connection a moment later. Until then its check that it has the library passes.
  describe('and has not noticed it yet', () => {
    it('finishes a document whose replacement was refused', async () => {
      const { release, reached } = pauseEmbedder();
      const { body } = await app.upload('long.md', 'a long document');
      await reached();
      takeOverAfterCheck();
      expect((await replace(body.file.id, 'long v2.md', 'another document')).status).toBe(503);
      await giveBack();
      release();
      expect(await app.waitFor(body.file.id)).toMatchObject({ name: 'long.md', status: 'ready' });
    });

    it.each(['replace', 'cancel'])(
      'finishes a new version when the request to %s it was refused',
      async (what) => {
        const { id } = await app.addUpload('plan.md', 'the plan');
        const { release, reached } = pauseEmbedder();
        expect((await replace(id, 'plan v2.md', 'the second plan')).status).toBe(202);
        await reached();
        takeOverAfterCheck();
        const refused =
          what === 'replace'
            ? await replace(id, 'plan v3.md', 'the third plan')
            : await app.api(`/api/documents/${id}/replacement`, { method: 'DELETE' });
        expect(refused.status).toBe(503);
        await giveBack();
        release();
        await expect.poll(async () => (await read(id)).name, { timeout: 10_000 }).toBe('plan v2.md');
      },
    );

    it('finishes a saved text when saving over it was refused', async () => {
      const { release, reached } = pauseEmbedder();
      const first = app.tool('save_text', { name: 'note.md', text: 'a note' });
      await reached();
      takeOverAfterCheck();
      const second = await app.tool('save_text', { name: 'note.md', text: 'another note', overwrite: true });
      expect(second.error).toContain('LIBRARY_UNAVAILABLE');
      await giveBack();
      release();
      expect(await first).toMatchObject({ error: null, data: { file: { status: 'ready' } } });
    });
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
