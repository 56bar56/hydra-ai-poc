import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEmbedder, startApp, tempFolder, type TestApp } from './helpers/app.ts';

let app: TestApp;
let embedder: FakeEmbedder;
let folder: Awaited<ReturnType<typeof tempFolder>>;
let allowed: string;

beforeEach(async () => {
  folder = await tempFolder();
  allowed = join(folder.path, 'docs');
  await mkdir(allowed);
  embedder = new FakeEmbedder();
  app = await startApp({ allowedFolders: [allowed], maxFileSizeMb: 0.5 }, embedder);
});
afterEach(async () => {
  await app.close();
  await folder.remove();
});

const onDisk = async (name: string, text: string, base = allowed) => {
  const path = join(base, name);
  await writeFile(path, text);
  return path;
};
const total = async () => (await app.api('/api/files')).body.total;

describe('save_text and read_file', () => {
  it('returns Hebrew text exactly as saved, through MCP and the API', async () => {
    const text = '# סיכום\r\nשָׁלוֹם, Dana! 👋\n\n  שורה "אחרונה"';
    const { data } = await app.tool('save_text', { name: 'סיכום פגישה.md', text });
    expect(data).toMatchObject({
      result: 'added',
      file: { name: 'סיכום פגישה.md', status: 'ready', type: 'markdown' },
    });
    expect((await app.tool('read_file', { file_id: data.file.id })).data.text).toBe(text);
    expect((await app.api(`/api/files/${data.file.id}/content`)).body.text).toBe(text);
  });

  it('returns long text in pages that join back together', async () => {
    const text =
      Array.from({ length: 900 }, (_, i) => `שורה ${i} with 👋 emoji and text`).join('\r\n') +
      '👋'.repeat(9000);
    const { data } = await app.tool('save_text', { name: 'long.txt', text });
    expect(await app.readAll(data.file.id)).toBe(text);

    const second = (await app.tool('read_file', { file_id: data.file.id, page: 2 })).data;
    const line = Number(/שורה (\d+)/.exec(second.text)![1]) + 1;
    expect(second.from.from_line).toBe(line);
    const past = await app.tool('read_file', { file_id: data.file.id, page: 99 });
    expect(past.error).toMatch(/^PAGE_OUT_OF_RANGE: .*1 to \d/);
  });

  it('replaces text only when asked', async () => {
    const first = await app.tool('save_text', { name: 'Notes.md', text: 'first version' });
    expect((await app.tool('save_text', { name: 'notes.md', text: 'second' })).error).toMatch(/^NAME_EXISTS/);
    const second = await app.tool('save_text', { name: 'notes.md', text: 'second', overwrite: true });
    expect(second.data).toMatchObject({ result: 'updated', file: { id: first.data.file.id } });
    expect(await app.readAll(first.data.file.id)).toBe('second');
  });

  it('never replaces a file the user added', async () => {
    const mine = await app.addUpload('plan.md', 'my plan');
    const saved = await app.tool('save_text', { name: 'plan.md', text: 'bot plan', overwrite: true });
    expect(saved.data.file.id).not.toBe(mine.id);
    expect(await app.readAll(mine.id)).toBe('my plan');
  });

  it.each(['../up.md', 'a/b.md', 'C:\\x.md', 'x.exe', 'noextension', 'a.md:hidden', '.md/..'])(
    'rejects the name %s',
    async (name) => {
      expect((await app.tool('save_text', { name, text: 'x' })).error).toMatch(/^INVALID_INPUT/);
      expect(await total()).toBe(0);
    },
  );

  it('accepts just under 1 MB and rejects more', async () => {
    const under = '\u0001'.repeat(1024 * 1024 - 1); // each byte takes six in JSON
    expect((await app.tool('save_text', { name: 'big.txt', text: under })).error).toBeNull();
    const over = await app.tool('save_text', { name: 'bigger.txt', text: 'x'.repeat(1024 * 1024 + 1) });
    expect(over.error).toMatch(/^FILE_TOO_LARGE: .*1 MB/);
  });

  it('explains a wrong ID', async () => {
    expect((await app.tool('read_file', { file_id: 'plan.md' })).error).toMatch(
      /^FILE_NOT_FOUND: .*List the files/,
    );
    expect((await app.api('/api/files/nope')).status).toBe(404);
  });
});

describe('upload', () => {
  it('returns at once, shows progress and ends ready', async () => {
    const resume = embedder.pause();
    const { status, body } = await app.upload('נוהל עבודה.txt', 'נוהל עבודה מהבית');
    expect(status).toBe(202);
    expect(body).toMatchObject({ result: 'added', file: { name: 'נוהל עבודה.txt', status: 'processing' } });
    const id = body.file.id;
    await expect.poll(async () => (await app.api(`/api/files/${id}`)).body.progress?.stage).toBe('embedding');
    expect((await app.api(`/api/files/${id}/content`)).body.error.code).toBe('FILE_NOT_READY');
    expect((await app.tool('search_files', { query: 'נוהל' })).data.results).toEqual([]);

    resume();
    expect(await app.waitFor(id)).toMatchObject({ status: 'ready', progress: null, error: null });
    expect(await app.readAll(id)).toBe('נוהל עבודה מהבית');
  });

  it('rejects large, unsupported and disguised files and leaves nothing behind', async () => {
    const pdf = '%PDF-1.7 hello';
    const cases: [string, string | Uint8Array, number, string][] = [
      ['big.txt', 'x'.repeat(600 * 1024), 413, 'FILE_TOO_LARGE'],
      ['app.exe', 'x', 415, 'UNSUPPORTED_TYPE'],
      ['fake.txt', pdf, 415, 'UNSUPPORTED_TYPE'],
      ['fake.pdf', 'just text', 415, 'UNSUPPORTED_TYPE'],
      ['fake.docx', pdf, 415, 'UNSUPPORTED_TYPE'],
      ['binary.py', new Uint8Array([1, 0, 2, 0]), 415, 'UNSUPPORTED_TYPE'],
    ];
    for (const [name, data, status, code] of cases) {
      const response = await app.upload(name, data);
      expect([name, response.status, response.body.error?.code]).toEqual([name, status, code]);
    }
    const noFile = await app.api('/api/files', { method: 'POST' });
    expect(noFile.body.error.code).toBe('INVALID_INPUT');
    const broken = await app.api('/api/files', {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      body: '--x\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\ncut off',
    });
    expect(broken.body.error.code).toBe('INVALID_INPUT');
    expect(await app.leftovers()).toEqual([]);
    expect(await total()).toBe(0);
  });

  it('reads UTF-8, UTF-16 and Windows-1255 Hebrew', async () => {
    const text = 'שלום עולם';
    const windows1255 = Uint8Array.from(text, (char) =>
      char === ' ' ? 32 : char.charCodeAt(0) - 0x05d0 + 0xe0,
    );
    const bom = (data: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(data, 'utf16le')]);
    const utf8 = await app.addUpload('a.txt', text);
    const utf16 = await app.addUpload('b.txt', bom(text));
    const old = await app.addUpload('c.txt', windows1255);
    for (const file of [utf8, utf16, old]) expect(await app.readAll(file.id)).toBe(text);
    expect([utf8.warnings.length, utf16.warnings.length]).toEqual([0, 0]);
    expect(old.warnings[0]).toContain('Windows-1255');
  });

  it('shows why a file failed, and tries again when it is added again', async () => {
    const empty = await app.addUpload('empty.txt', '  \n ');
    expect(empty).toMatchObject({ status: 'failed', error: { code: 'NO_TEXT_FOUND' } });

    embedder.isDown = true;
    const failed = await app.addUpload('plan.txt', 'the plan');
    expect(failed).toMatchObject({ status: 'failed', error: { code: 'EMBEDDING_UNAVAILABLE' } });
    embedder.isDown = false;
    expect(await app.addUpload('plan.txt', 'the plan')).toMatchObject({
      id: failed.id,
      status: 'ready',
      error: null,
    });
  });
});

describe('add_file', () => {
  it('waits until the file is ready and reports rising progress', async () => {
    const path = await onDisk('main.py', 'print("שלום")\n');
    const progress: number[] = [];
    const { data } = await app.tool(
      'add_file',
      { path },
      { onprogress: (update: { progress: number }) => progress.push(update.progress) },
    );
    expect(data).toMatchObject({ result: 'added', file: { status: 'ready', type: 'code', origin: 'path' } });
    // Extracting, chunking and embedding. None may be missed, even for a file this small.
    expect(progress).toEqual([1, 20, 25]);
    expect(await app.leftovers()).toEqual([]);
  });

  it('says when no folders are allowed', async () => {
    const closed = await startApp();
    try {
      const { error } = await closed.tool('add_file', { path: await onDisk('a.txt', 'a') });
      expect(error).toMatch(/^NO_ALLOWED_FOLDERS/);
    } finally {
      await closed.close();
    }
  });

  it('blocks every way out of the allowed folder', async () => {
    const outside = join(folder.path, 'docs-private');
    await mkdir(outside);
    const secret = await onDisk('secret.txt', 'secret', outside);
    await onDisk('a.txt', 'visible text');
    // A junction needs no special rights on Windows.
    await symlink(outside, join(allowed, 'link'), 'junction');
    await symlink(join(folder.path, 'gone'), join(allowed, 'broken'), 'junction');

    const blocked = [
      `${allowed}/../docs-private/secret.txt`,
      secret,
      join(allowed, 'link', 'secret.txt'),
      // The same answer for files that do not exist, so the error reveals nothing.
      join(outside, 'missing.txt'),
      join(allowed, 'link', 'missing.txt'),
      join(allowed, 'broken'),
    ];
    if (process.platform === 'win32') {
      blocked.push('\\\\server\\share\\a.txt', `\\\\?\\${secret}`, `${join(allowed, 'a.txt')}:hidden`);
    }
    const errors = new Set<string>();
    for (const path of blocked)
      errors.add((await app.tool('add_file', { path })).error ?? `allowed: ${path}`);
    expect([...errors]).toEqual([expect.stringMatching(/^PATH_NOT_ALLOWED/)]);
    expect(await total()).toBe(0);
  });

  it('explains other wrong paths', async () => {
    await mkdir(join(allowed, 'folder.txt'));
    const error = async (path: string) => (await app.tool('add_file', { path })).error;
    expect(await error(join(allowed, 'missing.txt'))).toMatch(/^SOURCE_NOT_FOUND/);
    expect(await error(join(allowed, 'folder.txt'))).toMatch(/^INVALID_INPUT: .*not a file/);
    expect(await error('a.txt')).toMatch(/^INVALID_INPUT: .*full path/);
    expect(await error(await onDisk('big.txt', 'x'.repeat(600 * 1024)))).toMatch(/^FILE_TOO_LARGE: .*0.5 MB/);
    expect(await app.leftovers()).toEqual([]);
  });

  it('finishes indexing after the client leaves', async () => {
    const resume = embedder.pause();
    const stop = new AbortController();
    const call = app.tool('add_file', { path: await onDisk('a.txt', 'some text') }, { signal: stop.signal });
    call.catch(() => undefined);
    await expect.poll(total).toBe(1);
    stop.abort();
    await expect(call).rejects.toThrow();
    resume();
    const [file] = (await app.api('/api/files')).body.files;
    expect((await app.waitFor(file.id)).status).toBe('ready');
  });
});

describe('delete', () => {
  it('removes the library copy and never the original', async () => {
    const path = await onDisk('a.txt', 'original text');
    const { data } = await app.tool('add_file', { path });
    const id = data.file.id;
    expect(await readdir(join(app.filesDir, id))).toHaveLength(1);

    expect((await app.tool('delete_file', { file_id: id })).data).toEqual({
      deleted: true,
      file_id: id,
      file_name: 'a.txt',
    });
    expect(await readFile(path, 'utf8')).toBe('original text');
    expect(await readdir(app.filesDir)).toEqual(['incoming']);
    expect((await app.tool('read_file', { file_id: id })).error).toMatch(/^FILE_NOT_FOUND/);
    expect((await app.tool('search_files', { query: 'original' })).data.results).toEqual([]);
    expect((await app.api(`/api/files/${id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('cancels indexing for good, also for a file that is still waiting', async () => {
    const resume = embedder.pause();
    const running = (await app.upload('a.txt', 'first')).body.file.id;
    const waiting = (await app.upload('b.txt', 'second')).body.file.id;
    expect((await app.api(`/api/files/${waiting}`, { method: 'DELETE' })).status).toBe(200);
    expect((await app.api(`/api/files/${running}`, { method: 'DELETE' })).status).toBe(200);
    resume();
    expect((await app.addUpload('c.txt', 'third')).status).toBe('ready');
    expect((await app.api('/api/files')).body.files.map((file: { name: string }) => file.name)).toEqual([
      'c.txt',
    ]);
    expect(await readdir(app.filesDir)).toHaveLength(2);
  });

  it('is marked as destructive and takes only an ID', async () => {
    const tool = (await app.client.listTools()).tools.find(({ name }) => name === 'delete_file')!;
    expect(tool.annotations?.destructiveHint).toBe(true);
    expect(Object.keys(tool.inputSchema.properties!)).toEqual(['file_id']);
  });
});

describe('adding the same file twice', () => {
  const add = async (path: string) => (await app.tool('add_file', { path })).data;

  it('keeps one file for the same path and content', async () => {
    const path = await onDisk('a.txt', 'same');
    const first = await add(path);
    expect(await add(path)).toMatchObject({ result: 'already_exists', file: { id: first.file.id } });
    expect(await total()).toBe(1);
  });

  it('replaces the content when the file changed', async () => {
    const path = await onDisk('a.txt', 'apples are red');
    const first = await add(path);
    await onDisk('a.txt', 'bananas are yellow');
    expect(await add(path)).toMatchObject({
      result: 'updated',
      file: { id: first.file.id, status: 'ready' },
    });
    const { results } = (await app.tool('search_files', { query: 'apples' })).data;
    expect(results.map((hit: { text: string }) => hit.text)).toEqual(['bananas are yellow']);
    expect(await readdir(join(app.filesDir, first.file.id))).toHaveLength(1);
  });

  it('returns the existing file for the same content elsewhere', async () => {
    const original = await onDisk('a.txt', 'same');
    const first = await add(original);
    const second = await add(await onDisk('copy.txt', 'same'));
    expect(second).toMatchObject({ result: 'already_exists', file: { id: first.file.id, name: 'a.txt' } });
    expect(second.file.source_path.toLowerCase()).toContain('a.txt');
    const upload = await app.upload('c.txt', 'same');
    expect([upload.status, upload.body.file.id]).toEqual([200, first.file.id]);
  });

  it('keeps files that only share a name', async () => {
    await app.addUpload('a.txt', 'one');
    await app.addUpload('a.txt', 'two');
    await add(await onDisk('a.txt', 'three'));
    expect(await total()).toBe(3);
  });

  it('waits for the running job, and upload does not', async () => {
    const resume = embedder.pause();
    const { file } = (await app.upload('a.txt', 'same')).body;
    const again = await app.upload('a.txt', 'same');
    expect(again).toMatchObject({ status: 200, body: { file: { id: file.id, status: 'processing' } } });
    const waiting = add(await onDisk('b.txt', 'same'));
    setTimeout(resume, 100);
    expect(await waiting).toMatchObject({ result: 'already_exists', file: { id: file.id, status: 'ready' } });
  });

  it('keeps the old version when the new one fails', async () => {
    const path = await onDisk('a.txt', 'good version');
    const { file } = await add(path);
    await onDisk('a.txt', 'new version');
    embedder.isDown = true;
    expect((await app.tool('add_file', { path })).error).toMatch(/^EMBEDDING_UNAVAILABLE/);
    embedder.isDown = false;
    expect(await app.readAll(file.id)).toBe('good version');
    expect((await app.tool('search_files', { query: 'good' })).data.results).toHaveLength(1);
    expect(await add(path)).toMatchObject({ result: 'updated', file: { id: file.id } });
    expect(await app.readAll(file.id)).toBe('new version');
  });

  it('makes one file from equal uploads at the same moment', async () => {
    const uploads = await Promise.all(Array.from({ length: 5 }, () => app.upload('a.txt', 'same')));
    expect(new Set(uploads.map(({ body }) => body.file.id)).size).toBe(1);
    expect(uploads.filter(({ status }) => status === 202)).toHaveLength(1);
  });

  it('does not merge a user file with a text the bot saved', async () => {
    const saved = (await app.tool('save_text', { name: 'n.txt', text: 'same' })).data.file;
    expect((await app.addUpload('mine.txt', 'same')).id).not.toBe(saved.id);
  });
});

it("removes this run's copies on shutdown", async () => {
  const other = await startApp();
  await other.addUpload('a.txt', 'text');
  await other.close();
  await expect(readdir(other.filesDir)).rejects.toThrow(/ENOENT/);
  await rm(other.filesDir, { recursive: true, force: true });
});
