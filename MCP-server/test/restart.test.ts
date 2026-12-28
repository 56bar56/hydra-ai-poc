import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEmbedder, startApp, tempFolder, TOKEN, type TestApp } from './helpers/app.ts';
import { createDatabase, SERVER_URL } from './helpers/database.ts';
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
