import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { toSource, type SearchResult } from '../../agent/src/source.ts';
import type * as Ui from '../../barbot/src/api/types.ts';
import type { toCollection, toDocument, toPassages, toSearchHit } from '../src/api/ui-format.ts';
import { FakeEmbedder, startApp, tempFolder, TOKEN, type TestApp } from './helpers/app.ts';
import { makePdf } from './helpers/pdf.ts';

// The type check fails here if the server and the UI no longer agree on a format.
type Fits<Server extends Expected, Expected> = Server;
export type Contract = [
  Fits<ReturnType<typeof toDocument>, Ui.KnowledgeDocument>,
  Fits<ReturnType<typeof toPassages>, Ui.Passage[]>,
  Fits<ReturnType<typeof toSearchHit>, Ui.SearchHit>,
  Fits<ReturnType<typeof toCollection>, Ui.Collection>,
];

let app: TestApp;
let embedder: FakeEmbedder;
let folder: Awaited<ReturnType<typeof tempFolder>>;

beforeEach(async () => {
  folder = await tempFolder();
  embedder = new FakeEmbedder();
  app = await startApp(
    {
      allowedFolders: [folder.path],
      maxFileSizeMb: 0.5,
      ocr: { enabled: false },
    },
    embedder,
  );
});
afterEach(async () => {
  await app.close();
  await folder.remove();
});

const headers = { authorization: `Bearer ${TOKEN}` };
const call = (path: string, init: RequestInit = {}) => fetch(`${app.url}/api${path}`, { ...init, headers });
const get = async <T>(path: string): Promise<T> => (await (await call(path)).json()) as T;
const documents = () => get<Ui.KnowledgeDocument[]>('/documents');

async function upload(...files: [name: string, data: string | Uint8Array][]) {
  const body = new FormData();
  for (const [name, data] of files) {
    body.append('files', new Blob([data as string | Uint8Array<ArrayBuffer>]), name);
  }
  const response = await call('/documents', { method: 'POST', body });
  return { status: response.status, result: (await response.json()) as Ui.UploadResult };
}

/** Uploads one file and polls the list like the UI does, until processing ends. */
async function add(name: string, data: string | Uint8Array): Promise<Ui.KnowledgeDocument> {
  const { result } = await upload([name, data]);
  return settled(result.accepted[0]!.id);
}

async function settled(id: string): Promise<Ui.KnowledgeDocument> {
  await app.waitFor(id);
  return (await documents()).find((document) => document.id === id)!;
}

it('takes an upload from processing to ready', async () => {
  const resume = embedder.pause();
  const { status, result } = await upload(['נוהל עבודה.md', '# נוהל']);
  expect(status).toBe(202);
  expect(result).toEqual({
    accepted: [
      {
        id: expect.any(String),
        name: 'נוהל עבודה.md',
        type: 'md',
        sizeBytes: 10,
        status: 'processing',
        error: null,
        uploadedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
        version: 1,
        versionUploadedAt: expect.any(String),
        replacement: null,
        warnings: [],
      },
    ],
    rejected: [],
  });
  const { id } = result.accepted[0]!;
  expect((await call(`/documents/${id}/passages`)).status).toBe(409);
  resume();
  expect(await settled(id)).toMatchObject({ id, status: 'ready', error: null });
});

it('accepts good files when others in the batch are rejected', async () => {
  const { status, result } = await upload(
    ['a.exe', 'x'],
    ['big.md', 'x'.repeat(600 * 1024)],
    ['notes.txt', 'not a type the UI offers'],
    ['fake.pdf', 'not a PDF'],
    ['good.MD', 'fine'],
  );
  expect(status).toBe(202);
  expect(result.accepted.map(({ name }) => name)).toEqual(['good.MD']);
  expect(Object.fromEntries(result.rejected.map(({ name, reason }) => [name, reason]))).toEqual({
    'a.exe': 'unsupported_type',
    'big.md': 'too_large',
    'notes.txt': 'unsupported_type',
    'fake.pdf': 'unsupported_type',
  });
  expect(await app.leftovers()).toEqual([]);
  expect((await call('/documents', { method: 'POST' })).status).toBe(400);
});

it('lists the newest first, also when there are many', async () => {
  for (let batch = 0; batch < 5; batch++) {
    await upload(
      ...Array.from({ length: 41 }, (_, i): [string, string] => [`${batch}-${i}.md`, `${batch}-${i}`]),
    );
  }
  const list = await documents();
  expect(list).toHaveLength(205);
  expect(list[0]!.name).toBe('4-40.md');
  expect(list.at(-1)!.name).toBe('0-0.md');
});

it('gives the reason when a file fails', async () => {
  const office = (text: string) =>
    Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(600), Buffer.from(text, 'utf16le')]);
  expect((await add('locked.pdf', makePdf(['x'], { password: true }))).error).toBe('password_protected');
  expect((await add('locked.docx', office('EncryptedPackage'))).error).toBe('password_protected');
  expect((await add('old.docx', office('WordDocument'))).error).toBe('unreadable');
  expect((await add('bad.pdf', '%PDF-1.7 broken')).error).toBe('unreadable');
  expect((await add('scan.pdf', makePdf(['']))).error).toBe('unreadable');
  embedder.isDown = true;
  expect((await add('ok.md', 'text')).error).toBe('internal');
});

it('retries a failed file from the stored copy, and only a failed one', async () => {
  embedder.isDown = true;
  const { id } = await add('plan.md', 'the plan');
  const retry = () => call(`/documents/${id}/retry`, { method: 'POST' });
  expect((await retry()).status).toBe(202);
  expect((await settled(id)).status).toBe('failed'); // a second failure must keep the copy too

  embedder.isDown = false;
  const response = await retry();
  expect(response.status).toBe(202);
  expect(await response.json()).toMatchObject({ id, name: 'plan.md', status: 'processing', error: null });
  expect(await settled(id)).toMatchObject({ status: 'ready', error: null });
  expect(await app.readAll(id)).toBe('the plan');
  expect((await retry()).status).toBe(409);
  expect((await call('/documents/unknown/retry', { method: 'POST' })).status).toBe(404);
});

it('downloads the exact original, whatever its status', async () => {
  const data = makePdf(['hello']);
  const name = "נוהל (סופי) it's.pdf";
  const { id } = await add(name, data);
  const response = await call(`/documents/${id}/content`);
  expect(Buffer.from(await response.arrayBuffer()).equals(data)).toBe(true);
  const disposition = response.headers.get('content-disposition')!;
  expect(disposition).toMatch(/^attachment; filename\*=UTF-8''[\w%.-]+$/);
  expect(decodeURIComponent(disposition.split("''")[1]!)).toBe(name);

  const failed = await add('bad.pdf', '%PDF-1.7 broken');
  expect(await (await call(`/documents/${failed.id}/content`)).text()).toBe('%PDF-1.7 broken');
});

it('says so when our copy of the original is gone', async () => {
  const ready = await add('plan.md', 'the plan');
  const failed = await add('bad.pdf', '%PDF-1.7 broken');
  for (const { id } of [ready, failed]) await rm(join(app.filesDir, id), { recursive: true });

  for (const response of [
    await call(`/documents/${ready.id}/content`),
    await call(`/documents/${ready.id}/content`, { method: 'HEAD' }),
    await call(`/documents/${failed.id}/retry`, { method: 'POST' }),
  ]) {
    expect(response.status).toBe(410);
    expect(response.headers.get('content-disposition')).toBeNull();
  }
  const { error } = (await (await call(`/documents/${ready.id}/content`)).json()) as {
    error: { code: string; message: string };
  };
  expect(error.code).toBe('ORIGINAL_MISSING');
  expect(error.message).toContain('"plan.md"');
  expect(await app.readAll(ready.id)).toBe('the plan'); // the text is still there
});

it('downloads the version in use when a newer one failed', async () => {
  const path = join(folder.path, 'a.md');
  await writeFile(path, 'version one');
  const { data } = await app.tool('add_file', { path });
  await writeFile(path, 'version two');
  embedder.isDown = true;
  await app.tool('add_file', { path });
  const { id } = data.file;
  expect(await (await call(`/documents/${id}/content`)).text()).toBe('version one');
  expect(await readdir(join(app.filesDir, id))).toHaveLength(1);
});

it('returns passages by heading, in order, without repeating text', async () => {
  const long = Array.from({ length: 400 }, (_, i) => `Sentence number ${i}.`).join(' ');
  const text = `Before\n\n# API\nintro\n## Rate limits\n${long}\n\`\`\`sh\n# not a heading\n\`\`\`\n# סיכום #\nסוף\n`;
  const { id } = await add('notes.md', text);
  const passages = await get<Ui.Passage[]>(`/documents/${id}/passages`);
  expect(passages.map(({ location }) => location)).toEqual(
    ['notes.md', 'API', 'API > Rate limits', 'סיכום'].map((value) => ({ kind: 'section', value })),
  );
  expect(passages[2]!.text).toBe(`## Rate limits\n${long}\n\`\`\`sh\n# not a heading\n\`\`\``);
  expect(await app.readAll(id)).toBe(text);
});

it('names a place the same in passages, both searches and the sources of the agent', async () => {
  const text =
    'Start here with maps\n# Leave\n## Overview\nEighteen vacation days\n# Travel\n## Overview\nFlights and hotels\n';
  const { id } = await add('rules.md', text);
  const passages = await get<Ui.Passage[]>(`/documents/${id}/passages`);
  expect(passages.map(({ location }) => location.value)).toEqual([
    'rules.md',
    'Leave',
    'Leave > Overview',
    'Travel',
    'Travel > Overview',
  ]);

  for (const [query, value] of [
    ['Flights and hotels', 'Travel > Overview'],
    ['vacation days', 'Leave > Overview'],
    ['Start here with maps', 'rules.md'],
  ]) {
    const [hit] = await get<Ui.SearchHit[]>(`/search?q=${encodeURIComponent(query!)}`);
    const passage = passages.find((item) => item.text.includes(query!))!;
    expect(passage.location).toEqual({ kind: 'section', value });
    expect(hit!.location).toEqual(passage.location);

    const { data } = await app.tool('search_files', { query });
    expect(data.results[0].place).toEqual(passage.location);
    expect(toSource(data.results[0] as SearchResult)).toEqual({
      documentId: id,
      documentName: 'rules.md',
      location: passage.location,
      passage: data.results[0].text.trim(),
    } satisfies Pick<Ui.Citation, 'documentId' | 'documentName' | 'location' | 'passage'>);
  }
});

it('returns passages by page', async () => {
  const { id } = await add('two.pdf', makePdf(['First page', 'Second page']));
  expect(await get(`/documents/${id}/passages`)).toEqual([
    { location: { kind: 'page', value: '1' }, text: 'First page' },
    { location: { kind: 'page', value: '2' }, text: 'Second page' },
  ]);
});

it('searches with a source and a score from 0 to 1', async () => {
  const { id } = await add('notes.md', '# General\nhello there\n# Rate limits\nThe limit is 600 requests');
  const hits = await get<Ui.SearchHit[]>('/search?q=600%20requests');
  expect(hits[0]).toEqual({
    documentId: id,
    documentName: 'notes.md',
    location: { kind: 'section', value: 'Rate limits' },
    text: expect.stringContaining('600 requests'),
    score: 1,
  });
  for (const { score } of hits) expect(score).toBeGreaterThan(0);
  expect(await get('/search?q=')).toEqual([]);
});

it('deletes a document with its text, and updates the storage', async () => {
  const before = await get<Ui.StorageInfo>('/storage');
  expect(before.usedBytes).toBe(0);
  expect(before.totalBytes).toBeGreaterThan(0);
  const { id } = await add('a.md', 'rollback plan');
  expect((await get<Ui.StorageInfo>('/storage')).usedBytes).toBe(13);

  const response = await call(`/documents/${id}`, { method: 'DELETE' });
  expect([response.status, await response.text()]).toEqual([204, '']);
  expect(await documents()).toEqual([]);
  expect(await get('/search?q=rollback')).toEqual([]);
  expect((await get<Ui.StorageInfo>('/storage')).usedBytes).toBe(0);
  expect((await call(`/documents/${id}`, { method: 'DELETE' })).status).toBe(404);
});

it('shows files the bot added too', async () => {
  await app.tool('save_text', { name: 'summary.md', text: 'by the bot' });
  await app.tool('save_text', { name: 'summary.txt', text: 'by the bot too' });
  await mkdir(join(folder.path, 'src'));
  await writeFile(join(folder.path, 'src', 'main.py'), 'print(1)');
  await app.tool('add_file', { path: join(folder.path, 'src', 'main.py') });
  expect((await documents()).map(({ name, type }) => [name, type])).toEqual([
    ['main.py', 'code'],
    ['summary.txt', 'txt'],
    ['summary.md', 'md'],
  ]);
});

it('accepts uploads from the UI dev server without extra settings, and from no other website', async () => {
  const send = (origin: string) =>
    fetch(`${app.url}/api/documents/x`, { method: 'DELETE', headers: { ...headers, origin } });
  expect((await send('http://localhost:5173')).status).toBe(404);
  expect((await send('http://localhost:5174')).status).toBe(404);
  expect((await send('http://evil.example')).status).toBe(403);
});

it('sends warnings with a code and their places, and the message on the other routes', async () => {
  const drawing = { draw: '100 100 300 300 re f' };
  const document = await add('plan.pdf', makePdf(['Some text', drawing, drawing]));
  const message = 'No text on 2 page(s), which may be scanned: page 2, page 3';
  expect(document).toMatchObject({
    status: 'ready',
    warnings: [
      {
        code: 'no_text',
        message,
        count: 2,
        locations: [
          { kind: 'page', value: '2' },
          { kind: 'page', value: '3' },
        ],
      },
    ],
  });
  expect(await get(`/files/${document.id}`)).toMatchObject({ warnings: [message] });
});
