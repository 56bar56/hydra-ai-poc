import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type * as Ui from '../../barbot/src/api/types.ts';
import { FakeEmbedder, startApp, TOKEN, type TestApp } from './helpers/app.ts';

let app: TestApp;
let embedder: FakeEmbedder;
let id: string;

beforeEach(async () => {
  embedder = new FakeEmbedder();
  app = await startApp({}, embedder);
  id = (await app.addUpload('old.md', 'apples are red')).id;
});
afterEach(() => app.close());

const document = async () =>
  ((await app.api('/api/documents')).body as Ui.KnowledgeDocument[]).find((item) => item.id === id)!;
const found = async (query: string) =>
  ((await app.api(`/api/search?q=${query}`)).body as Ui.SearchHit[]).map(({ text }) => text);
const cancel = async () =>
  (
    await fetch(`${app.url}/api/documents/${id}/replacement`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${TOKEN}` },
    })
  ).status;

function replace(name: string, text: string, target = id) {
  const form = new FormData();
  form.append('file', new Blob([text]), name);
  return app.api(`/api/documents/${target}/replacement`, { method: 'POST', body: form });
}

/** Waits until no new version is being indexed. */
async function settled(): Promise<Ui.KnowledgeDocument> {
  for (;;) {
    const current = await document();
    if (current.status !== 'processing' && current.replacement?.status !== 'processing') return current;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

it('uses the old version until the new one is ready', async () => {
  const before = await document();
  const resume = embedder.pause();
  const { status, body } = await replace('new.md', 'bananas are yellow');
  expect(status).toBe(202);
  expect(body).toEqual({ ...before, replacement: { name: 'new.md', status: 'processing', error: null } });
  expect(await found('apples')).toEqual(['apples are red']);
  expect(await app.readAll(id)).toBe('apples are red');

  resume();
  expect(await settled()).toMatchObject({
    name: 'new.md',
    version: 2,
    uploadedAt: before.uploadedAt,
    replacement: null,
  });
  expect(await found('apples')).toEqual(['bananas are yellow']);
  // The old copy is deleted just after the new version comes into use.
  await expect.poll(() => readdir(join(app.filesDir, id))).toHaveLength(1);
});

it('keeps the old version when the new one fails', async () => {
  embedder.isDown = true;
  await replace('new.md', 'bananas');
  expect(await settled()).toMatchObject({
    name: 'old.md',
    status: 'ready',
    version: 1,
    replacement: { name: 'new.md', status: 'failed', error: 'internal' },
  });
  embedder.isDown = false;
  expect(await app.readAll(id)).toBe('apples are red');
  expect(await cancel()).toBe(204);
  expect((await document()).replacement).toBeNull();
});

it('cancels, and can then get the same file again', async () => {
  const resume = embedder.pause();
  // Another file keeps the queue busy, so the new version is still waiting when it is cancelled.
  await app.upload('busy.md', 'something else');
  await replace('new.md', 'bananas');
  expect(await cancel()).toBe(204);
  expect((await document()).replacement).toBeNull();
  await replace('new.md', 'bananas');
  resume();
  expect(await settled()).toMatchObject({ version: 2, replacement: null });
  expect(await app.readAll(id)).toBe('bananas');
  const copy = await fetch(`${app.url}/api/documents/${id}/content`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  expect(await copy.text()).toBe('bananas');
});

it('uses the newest of two new versions', async () => {
  const resume = embedder.pause();
  await replace('b.md', 'bananas');
  await replace('c.md', 'cherries');
  resume();
  expect(await settled()).toMatchObject({ name: 'c.md', version: 2, replacement: null });
  expect(await app.readAll(id)).toBe('cherries');
});

it('replaces a failed document at once, still as version 1', async () => {
  embedder.isDown = true;
  const { body } = await app.upload('broken.md', 'broken');
  id = body.file.id;
  expect(await settled()).toMatchObject({ status: 'failed', version: 1 });
  embedder.isDown = false;
  expect((await replace('fixed.md', 'broken')).body).toMatchObject({
    name: 'fixed.md',
    status: 'processing',
  });
  expect(await settled()).toMatchObject({ name: 'fixed.md', status: 'ready', version: 1, replacement: null });
});

it('refuses identical content, wrong types and unknown documents', async () => {
  const error = (code: string) => ({ body: { error: { code } } });
  expect(await replace('same.md', 'apples are red')).toMatchObject({ status: 409, ...error('SAME_CONTENT') });
  expect(await replace('a.exe', 'x')).toMatchObject({ status: 415, ...error('UNSUPPORTED_TYPE') });
  expect(await replace('a.txt', 'x')).toMatchObject({ status: 415, ...error('UNSUPPORTED_TYPE') });
  expect(await replace('a.pdf', 'no PDF')).toMatchObject({ status: 415 });
  expect(await replace('a.md', 'x', 'unknown')).toMatchObject({ status: 404, ...error('FILE_NOT_FOUND') });
  expect(await document()).toMatchObject({ version: 1, replacement: null });
  expect(await app.leftovers()).toEqual([]);
});

it('counts versions of saved texts, and limits the tools to the given files', async () => {
  const save = (text: string) => app.tool('save_text', { name: 'n.md', text, overwrite: true });
  id = (await save('first')).data.file.id;
  await save('second');
  expect(await document()).toMatchObject({ version: 2, replacement: null });

  const names = async (file_ids?: string[]) =>
    (await app.tool('search_files', { query: 'apples', file_ids })).data.results.map(
      (hit: { file_name: string }) => hit.file_name,
    );
  expect((await names()).sort()).toEqual(['n.md', 'old.md']);
  expect(await names([id])).toEqual(['n.md']);
  expect(await names([])).toEqual([]);
  expect((await app.tool('list_files', { file_ids: [id] })).data).toMatchObject({ total: 1 });
});
