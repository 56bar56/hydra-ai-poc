import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryError } from '../src/library/errors.ts';
import { PostgresStore } from '../src/stores/postgres-store.ts';
import { FakeEmbedder, startApp, tempFolder, TOKEN, toVector, type TestApp } from './helpers/app.ts';
import { createDatabase, SERVER_URL } from './helpers/database.ts';
import { makePdf } from './helpers/pdf.ts';
import { startProgram } from './helpers/program.ts';

describe('a PostgreSQL library after a restart', () => {
  let database: Awaited<ReturnType<typeof createDatabase>>;
  let folder: Awaited<ReturnType<typeof tempFolder>>;
  let embedder: FakeEmbedder;
  let app: TestApp;

  const start = async (isModelDown = false) => {
    embedder = new FakeEmbedder();
    embedder.isDown = isModelDown;
    app = await startApp({ store: 'postgres', filesFolder: folder.path }, embedder, database.url);
  };
  beforeEach(async () => {
    database = await createDatabase();
    folder = await tempFolder();
    await start();
  });
  afterEach(async () => {
    await app.close();
    await folder.remove();
    await database.drop();
  });

  const download = async (id: string) => {
    const response = await fetch(`${app.url}/api/documents/${id}/content`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    return { status: response.status, text: await response.text() };
  };
  const found = async (query: string) =>
    (await app.tool('search_files', { query })).data.results.map((hit: { text: string }) => hit.text);

  it('still lists, reads, finds and downloads documents and saved text', async () => {
    const { id } = await app.addUpload('plan.md', 'the plan');
    const saved = (await app.tool('save_text', { name: 'note.md', text: 'a note' })).data.file.id;
    await app.close();
    await start();

    expect((await app.api('/api/files')).body.files.map((file: { id: string }) => file.id)).toEqual([
      saved,
      id,
    ]);
    expect(await app.readAll(id)).toBe('the plan');
    expect(await app.readAll(saved)).toBe('a note');
    expect(await found('plan')).toContain('the plan');
    expect(await found('note')).toContain('a note');
    expect(await download(id)).toEqual({ status: 200, text: 'the plan' });
    expect(await download(saved)).toEqual({ status: 200, text: 'a note' });
  });

  it('finishes documents that were waiting or being indexed when it stopped', async () => {
    embedder.pause();
    const uploads = [];
    // More than can be read at the same time, so some are still waiting.
    for (const name of ['a', 'b', 'c', 'd']) uploads.push(await app.upload(`${name}.md`, `text of ${name}`));
    await app.close();
    await start();

    for (const { body } of uploads) {
      expect(await app.waitFor(body.file.id)).toMatchObject({ status: 'ready', name: body.file.name });
    }
    expect(await found('text')).toHaveLength(4);
  });

  it('waits for the embedding model, which may start later than this server', async () => {
    embedder.pause();
    const { id } = (await app.upload('plan.md', 'the plan')).body.file;
    await app.close();
    await start(true);
    const progress = async () => (await app.api(`/api/files/${id}`)).body.progress?.stage;
    await expect.poll(progress).toBe('embedding');
    // Without a wait, new documents fail at once, so by now the first one has had its chance to fail.
    expect((await app.addUpload('new.md', 'new')).status).toBe('failed');
    embedder.isDown = false;
    expect(await app.waitFor(id)).toMatchObject({ status: 'ready' });
  });

  it.each([
    ['gone', (copy: string) => rm(copy)],
    ['damaged', (copy: string) => writeFile(copy, 'the pl')],
  ])('says why a document failed when its copy is %s, and accepts it again', async (_case, spoil) => {
    embedder.pause();
    const { id } = (await app.upload('plan.md', 'the plan')).body.file;
    await app.close();
    const [copy] = await readdir(join(folder.path, id));
    await spoil(join(folder.path, id, copy!));
    await start();

    const file = await app.waitFor(id);
    expect(file).toMatchObject({ status: 'failed', error: { code: 'ORIGINAL_MISSING' } });
    expect(file.error!.message).toMatch(/plan\.md.*add it again/i);
    expect(await app.addUpload('plan.md', 'the plan')).toMatchObject({ id, status: 'ready' });
  });

  const replace = (id: string, name: string, text: string) => {
    const form = new FormData();
    form.append('file', new Blob([text]), name);
    return app.api(`/api/documents/${id}/replacement`, { method: 'POST', body: form });
  };

  it('keeps the old version of a document that was being replaced', async () => {
    const { id } = await app.addUpload('old.md', 'apples are red');
    embedder.pause();
    expect((await replace(id, 'new.md', 'bananas are yellow')).status).toBe(202);
    await app.close();
    await start();

    const [document] = (await app.api('/api/documents')).body;
    expect(document).toMatchObject({ id, name: 'old.md', status: 'ready', version: 1, replacement: null });
    expect(await found('apples')).toEqual(['apples are red']);
    expect(await app.readAll(id)).toBe('apples are red');
    expect(await download(id)).toEqual({ status: 200, text: 'apples are red' });
    expect(await readdir(join(folder.path, id))).toHaveLength(1);
  });

  it('keeps telling the user that a replacement failed', async () => {
    const { id } = await app.addUpload('old.md', 'apples are red');
    embedder.isDown = true;
    await replace(id, 'new.md', 'bananas');
    const replacement = async () => (await app.api('/api/documents')).body[0].replacement;
    await expect.poll(replacement).toMatchObject({ status: 'failed' });
    await app.close();
    await start();
    expect(await replacement()).toMatchObject({ name: 'new.md', status: 'failed' });
  });

  it('removes copies that belong to no document, and nothing else', async () => {
    const { id } = await app.addUpload('plan.md', 'the plan');
    embedder.isDown = true;
    const failed = (await app.addUpload('failed.md', 'failed')).id;
    await app.close();

    const outside = await tempFolder();
    try {
      const sha = 'a'.repeat(64);
      const orphan = randomUUID();
      const linked = randomUUID();
      const notOurs = randomUUID();
      const leftovers = [`${orphan}/${sha}`, `${id}/${sha}`, `incoming/${randomUUID()}`];
      const kept = ['notes.txt', 'photos/cat.jpg', `photos/${sha}`, `${notOurs}/notes.txt`];
      for (const path of [...leftovers, ...kept]) {
        await mkdir(dirname(join(folder.path, path)), { recursive: true });
        await writeFile(join(folder.path, path), 'x');
      }
      await writeFile(join(outside.path, sha), 'x');
      await symlink(outside.path, join(folder.path, linked), 'junction');

      await start();
      expect((await readdir(folder.path)).sort()).toEqual(
        ['incoming', 'notes.txt', 'photos', id, failed, linked, notOurs].sort(),
      );
      expect(await app.leftovers()).toEqual([]);
      expect(await readdir(join(folder.path, id))).toHaveLength(1);
      for (const path of kept) await access(join(folder.path, path));
      expect(await readdir(outside.path)).toEqual([sha]);
      expect(await download(id)).toEqual({ status: 200, text: 'the plan' });
      expect(await download(failed)).toEqual({ status: 200, text: 'failed' }); // needed for a retry
    } finally {
      await outside.remove();
    }
  });

  it('recovers after the server was killed', async () => {
    const { id: replaced } = await app.addUpload('old.md', 'apples are red');
    await app.close();

    const model = createServer(() => undefined).listen(0, '127.0.0.1'); // never answers
    await once(model, 'listening');
    const settings = await tempFolder();
    const server = await startProgram(
      settings.path,
      {
        filesFolder: folder.path,
        embeddingModel: 'fake',
        ollamaUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}`,
      },
      database.url,
    );
    try {
      const url = await server.url();
      const send = async (path: string, name: string, text: string) => {
        const body = new FormData();
        body.append('file', new Blob([text]), name);
        const headers = { authorization: `Bearer ${TOKEN}` };
        const response = await fetch(url + path, { method: 'POST', body, headers });
        expect(response.status).toBe(202);
        return (await response.json()) as { file: { id: string } };
      };
      await send(`/api/documents/${replaced}/replacement`, 'new.md', 'bananas are yellow');
      const { id } = (await send('/api/files', 'plan.md', 'the plan')).file;
      expect(await readdir(join(folder.path, replaced))).toHaveLength(2);
      await server.kill();
      await start();

      expect(await app.waitFor(id)).toMatchObject({ name: 'plan.md', status: 'ready' });
      expect(await download(id)).toEqual({ status: 200, text: 'the plan' });
      const documents = (await app.api('/api/documents')).body;
      expect(documents).toContainEqual(
        expect.objectContaining({ id: replaced, name: 'old.md', status: 'ready', replacement: null }),
      );
      expect(await app.readAll(replaced)).toBe('apples are red');
      expect(await download(replaced)).toEqual({ status: 200, text: 'apples are red' });
      expect(await readdir(join(folder.path, replaced))).toHaveLength(1);
    } finally {
      await server.kill();
      model.closeAllConnections();
      model.close();
      await settings.remove();
    }
  });
});

describe('a long document after the server was killed', () => {
  const PAGES = 100; // one passage each
  const SAVED = 48; // three batches
  const pdf = makePdf(Array.from({ length: PAGES }, (_, i) => `Page ${i + 1} about topic${i * 7}`));
  let database: Awaited<ReturnType<typeof createDatabase>>;
  let folder: Awaited<ReturnType<typeof tempFolder>>;
  let app: TestApp | undefined;
  let id: string;

  const start = async (embedder: FakeEmbedder) =>
    (app = await startApp({ store: 'postgres', filesFolder: folder.path }, embedder, database.url));

  // The model answers for the first three batches only, and then the server is killed.
  beforeEach(async () => {
    database = await createDatabase();
    folder = await tempFolder();
    let answers = 0;
    const model = createServer((request, response) => {
      let body = '';
      request.on('data', (data) => (body += data));
      request.on('end', () => {
        if (++answers > SAVED / 16) return;
        const { input } = JSON.parse(body) as { input: string[] };
        response.end(JSON.stringify({ embeddings: input.map(toVector) }));
      });
    }).listen(0, '127.0.0.1');
    await once(model, 'listening');
    const settings = await tempFolder();
    const ollamaUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}`;
    const server = await startProgram(
      settings.path,
      { filesFolder: folder.path, embeddingModel: 'fake', ollamaUrl },
      database.url,
    );
    try {
      const body = new FormData();
      body.append('file', new Blob([new Uint8Array(pdf)]), 'long.pdf');
      const headers = { authorization: `Bearer ${TOKEN}` };
      const response = await fetch(`${await server.url()}/api/files`, { method: 'POST', body, headers });
      id = ((await response.json()) as { file: { id: string } }).file.id;
      await expect.poll(() => answers, { timeout: 10_000 }).toBe(SAVED / 16 + 1);
    } finally {
      await server.kill();
      model.closeAllConnections();
      model.close();
      await settings.remove();
    }
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
    await folder.remove();
    await database.drop();
  });

  it('embeds only the passages that were not saved, with the same result as without a stop', async () => {
    const embedder = new FakeEmbedder();
    const resumed = await start(embedder);
    expect(await resumed.waitFor(id)).toMatchObject({ status: 'ready' });
    expect(embedder.embedded).toHaveLength(PAGES - SAVED);
    expect(embedder.embedded[0]).toContain(`Page ${SAVED + 1} `);

    const otherDatabase = await createDatabase();
    const other = await startApp({ store: 'postgres' }, new FakeEmbedder(), otherDatabase.url);
    try {
      const whole = await other.addUpload('long.pdf', pdf);
      const results = async (from: TestApp, fileId: string) => ({
        passages: (await from.api(`/api/documents/${fileId}/passages`)).body,
        text: await from.readAll(fileId),
        hits: await Promise.all(
          ['topic70', 'topic630', 'Page 48', 'Page 49'].map(async (query) =>
            (await from.tool('search_files', { query })).data.results.map(
              ({ text, location }: { text: string; location: unknown }) => ({ text, location }),
            ),
          ),
        ),
      });
      expect(await results(resumed, id)).toEqual(await results(other, whole.id));
    } finally {
      await other.close();
      await otherDatabase.drop();
    }
  });

  it('shows progress that does not go back, and nothing of the content before it is complete', async () => {
    const embedder = new FakeEmbedder();
    const release = embedder.pause();
    const saves = vi.spyOn(PostgresStore.prototype, 'updateFile');
    const { api, tool, waitFor } = await start(embedder);
    // The stage was already "embedding" before the restart, so only the whole list shows that it got here again.
    // 48 of 100 passages were done, and that part counts from 25 to 99 percent.
    await expect
      .poll(() => saves.mock.calls.map(([, { progress }]) => progress), { timeout: 10_000 })
      .toEqual([
        { stage: 'embedding', percent: 60 }, // as the last run left it
        { stage: 'extracting', percent: 60 },
        { stage: 'chunking', percent: 60 },
        { stage: 'embedding', percent: 60 },
      ]);
    await expect
      .poll(async () => (await api(`/api/files/${id}`)).body.progress, { timeout: 10_000 })
      .toEqual({ stage: 'embedding', percent: 60 });
    saves.mockRestore();

    expect((await tool('search_files', { query: 'topic70' })).data.results).toEqual([]);
    expect((await tool('read_file', { file_id: id })).error).toContain('FILE_NOT_READY');
    release();
    expect(await waitFor(id)).toMatchObject({ status: 'ready' });
    expect((await tool('search_files', { query: 'topic70' })).data.results[0].text).toContain('topic70');
  });

  it('starts from the beginning when the vectors would be different', async () => {
    const embedder = new FakeEmbedder('another-model');
    const { waitFor } = await start(embedder);
    expect(await waitFor(id)).toMatchObject({ status: 'ready' });
    expect(embedder.embedded).toHaveLength(PAGES);
  });

  it('can be deleted before it continues, and added again from the beginning', async () => {
    const paused = new FakeEmbedder();
    paused.pause();
    const { api } = await start(paused);
    expect((await api(`/api/files/${id}`, { method: 'DELETE' })).status).toBe(200);
    await app!.close();

    const embedder = new FakeEmbedder();
    const { addUpload } = await start(embedder);
    expect(await addUpload('long.pdf', pdf)).toMatchObject({ status: 'ready' });
    expect(embedder.embedded).toHaveLength(PAGES);
  });
});

describe('a long document that failed halfway', () => {
  const pages = (last: string, count = 40) =>
    makePdf(Array.from({ length: count }, (_, i) => (i === count - 1 ? last : `Page ${i + 1}`)));

  /** The model stops after two batches of 16. */
  class FailingEmbedder extends FakeEmbedder {
    failsAfter = 32;
    override async embed(texts: string[], signal?: AbortSignal) {
      if (this.embedded.length === this.failsAfter) this.isDown = true;
      return super.embed(texts, signal);
    }
  }
  /** Works again, and forgets what it was asked before. */
  const repair = (embedder: FailingEmbedder) => {
    embedder.failsAfter = Infinity;
    embedder.isDown = false;
    embedder.embedded.length = 0;
  };

  let docs: Awaited<ReturnType<typeof tempFolder>>;
  let embedder: FailingEmbedder;
  let app: TestApp;
  beforeEach(async () => {
    docs = await tempFolder();
    embedder = new FailingEmbedder();
    app = await startApp({ allowedFolders: [docs.path] }, embedder);
  });
  afterEach(async () => {
    await app.close();
    await docs.remove();
  });

  it('continues when the user tries again', async () => {
    const { id, status } = await app.addUpload('long.pdf', pages('the end'));
    expect(status).toBe('failed');
    repair(embedder);
    const headers = { authorization: `Bearer ${TOKEN}` };
    const retry = await fetch(`${app.url}/api/documents/${id}/retry`, { method: 'POST', headers });
    expect(retry.status).toBe(202);
    expect(await app.waitFor(id)).toMatchObject({ status: 'ready' });
    expect(embedder.embedded).toHaveLength(8);
  });

  it('keeps its saved progress when the library is lost while its content is replaced', async () => {
    /** Stands still after a number of texts. */
    class HaltingEmbedder extends FakeEmbedder {
      haltsAfter = 32;
      override async embed(texts: string[], signal?: AbortSignal) {
        if (signal && this.embedded.length === this.haltsAfter) this.resume = this.pause();
        return super.embed(texts, signal);
      }
      resume?: () => void;
    }
    const database = await createDatabase();
    const files = await tempFolder();
    const settings = { store: 'postgres', filesFolder: files.path, allowedFolders: [docs.path] };
    const halting = new HaltingEmbedder();
    let server = await startApp(settings, halting, database.url);
    try {
      const path = join(docs.path, 'long.pdf');
      await writeFile(path, pages('the end', 60));
      void server.tool('add_file', { path }).catch(() => undefined);
      await expect.poll(() => halting.resume).toBeDefined();
      const { id } = (await server.api('/api/files')).body.files[0];

      const updateFile = PostgresStore.prototype.updateFile;
      const update = vi.spyOn(PostgresStore.prototype, 'updateFile');
      update.mockImplementation(async function (this: PostgresStore, fileId, changes) {
        if (changes.sha256) throw new LibraryError('LIBRARY_UNAVAILABLE', 'lost');
        await updateFile.call(this, fileId, changes);
      });
      await writeFile(path, pages('a new end', 60));
      expect((await server.tool('add_file', { path })).error).toContain('LIBRARY_UNAVAILABLE');
      update.mockRestore();

      // The first job was not replaced, so it goes on. It stops again after one more batch.
      const resume = halting.resume!;
      halting.resume = undefined;
      halting.haltsAfter = 48;
      resume();
      await expect.poll(() => halting.resume).toBeDefined();
      await server.close();

      const again = new FakeEmbedder();
      server = await startApp(settings, again, database.url);
      expect(await server.waitFor(id)).toMatchObject({ status: 'ready' });
      expect(again.embedded).toHaveLength(12);
      expect(again.embedded[0]).toContain('Page 49');
    } finally {
      vi.restoreAllMocks();
      await server.close();
      await files.remove();
      await database.drop();
    }
  });

  it('starts from the beginning when its content has changed', async () => {
    const path = join(docs.path, 'long.pdf');
    await writeFile(path, pages('the end'));
    expect((await app.tool('add_file', { path })).error).toContain('EMBEDDING_UNAVAILABLE');
    repair(embedder);
    await writeFile(path, pages('a new end')); // the first 39 pages are the same
    const { data } = await app.tool('add_file', { path });
    expect(data.file.status).toBe('ready');
    expect(embedder.embedded).toHaveLength(40);
  });
});

describe('the started program', () => {
  let folder: Awaited<ReturnType<typeof tempFolder>>;
  beforeEach(async () => {
    folder = await tempFolder();
  });
  afterEach(() => folder.remove());

  it.each([
    ['nothing answers', (url: URL) => (url.port = '9')],
    ['the password is wrong', (url: URL) => (url.password = 'wrong-secret')],
    ['the database does not exist', (url: URL) => (url.pathname = '/no_such_database')],
  ])('uses PostgreSQL by default, and explains how to connect when %s', async (_case, change) => {
    const url = new URL(SERVER_URL);
    change(url);
    const server = await startProgram(folder.path, { filesFolder: 'files' }, url.href);
    try {
      expect(await server.exited).toBe(1);
      expect(server.stderr()).toContain(`Cannot connect to PostgreSQL at ${url.host}`);
      expect(server.stderr()).toContain('docker compose up -d --wait postgres');
      expect(server.stderr()).toContain('LIBRARY_DATABASE_URL');
      expect(server.stderr()).not.toContain('wrong-secret');
      expect(server.stderr()).not.toMatch(/^\s+at /m); // a message for a person, not a stack trace
    } finally {
      await server.kill();
    }
  });

  it('finds the folder for copies next to the config file, and explains when it cannot use it', async () => {
    const database = await createDatabase();
    await writeFile(join(folder.path, 'files'), 'not a folder');
    const server = await startProgram(folder.path, { filesFolder: 'files' }, database.url);
    try {
      expect(await server.exited).toBe(1);
      expect(server.stderr()).toContain(join(folder.path, 'files'));
      expect(server.stderr()).toContain('filesFolder');
      expect(server.stderr()).not.toMatch(/^\s+at /m);
    } finally {
      await server.kill();
      await database.drop();
    }
  });
});
