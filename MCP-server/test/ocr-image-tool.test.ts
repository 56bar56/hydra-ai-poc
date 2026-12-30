import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { LibraryError } from '../src/library/errors.ts';
import { Library } from '../src/library/library.ts';
import { OcrService, type OcrServiceConfig } from '../src/ocr/service.ts';
import { MemoryStore } from '../src/stores/memory-store.ts';
import { FakeEmbedder } from './helpers/app.ts';
import { FakeOcrEngine } from './helpers/ocr.ts';

const baseOcrConfig: OcrServiceConfig = {
  enabled: true,
  languages: ['heb', 'eng'],
  maxImageBytes: 20 * 1024 * 1024,
  maxImagePixels: 25_000_000,
  maxImagesPerDocument: 100,
  imageTimeoutMs: 5000,
  minImageSide: 48,
  pdfRenderScale: 3,
};

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function setup(ocrOverrides: Partial<OcrServiceConfig> = {}, engine = new FakeOcrEngine([], 'hello')) {
  const root = await mkdtemp(join(tmpdir(), 'ocr-image-tool-'));
  const allowedDir = join(root, 'allowed');
  const filesDir = join(root, 'files');
  await mkdir(allowedDir, { recursive: true });
  await mkdir(filesDir, { recursive: true });
  const service = new OcrService({ ...baseOcrConfig, ...ocrOverrides }, engine);
  const library = new Library({
    store: new MemoryStore(),
    embedder: new FakeEmbedder(),
    filesDir,
    allowedFolders: [allowedDir],
    codeExtensions: [],
    maxFileBytes: 20 * 1024 * 1024,
    ocr: service,
    logError: () => {},
  });
  await library.open();
  cleanups.push(async () => {
    await library.close();
    await service.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, allowedDir, filesDir, library, service, engine };
}

async function tinyPng(): Promise<Buffer> {
  return sharp({ create: { width: 16, height: 16, channels: 4, background: '#ffffff' } })
    .png()
    .toBuffer();
}

async function leftovers(filesDir: string) {
  return {
    work: await readdir(join(filesDir, 'work')).catch(() => []),
    ocrInput: await readdir(join(filesDir, 'ocr-input')).catch(() => []),
  };
}

describe('Library.ocrImage', () => {
  it('recognizes an image from an allowed folder without touching the store', async () => {
    const { allowedDir, filesDir, library, engine } = await setup();
    const path = join(allowedDir, 'image.png');
    await writeFile(path, await tinyPng());
    const result = await library.ocrImage({ path, languages: ['eng'] });
    expect(result).toEqual({
      text: 'hello',
      confidence: 92,
      languages: ['eng'],
      status: 'recognized',
    });
    expect(engine.calls).toEqual([{ languages: ['eng'] }]);
    expect((await library.listFiles(1, 20)).total).toBe(0);
    expect(await leftovers(filesDir)).toEqual({ work: [], ocrInput: [] });
  });

  it('rejects paths outside allowed folders', async () => {
    const { root, filesDir, library } = await setup();
    const outside = join(root, 'outside.png');
    await writeFile(outside, await tinyPng());
    await expect(library.ocrImage({ path: outside })).rejects.toMatchObject({
      code: 'PATH_NOT_ALLOWED',
    });
    expect(await leftovers(filesDir)).toEqual({ work: [], ocrInput: [] });
  });

  it('reports a missing file inside an allowed folder', async () => {
    const { allowedDir, filesDir, library } = await setup();
    await expect(library.ocrImage({ path: join(allowedDir, 'missing.png') })).rejects.toMatchObject({
      code: 'SOURCE_NOT_FOUND',
    });
    expect(await leftovers(filesDir)).toEqual({ work: [], ocrInput: [] });
  });

  it('rejects a path file larger than maxImageBytes', async () => {
    const { allowedDir, filesDir, library } = await setup({ maxImageBytes: 1024 * 1024 });
    const path = join(allowedDir, 'large.png');
    await writeFile(path, Buffer.alloc(1024 * 1024 + 1));
    await expect(library.ocrImage({ path })).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
    expect(await leftovers(filesDir)).toEqual({ work: [], ocrInput: [] });
  });

  it('accepts raw base64 and base64 image data URLs', async () => {
    const { filesDir, library } = await setup();
    const image = await tinyPng();
    const raw = await library.ocrImage({ image: image.toString('base64') });
    expect(raw).toMatchObject({
      text: 'hello',
      confidence: 92,
      languages: ['heb', 'eng'],
      status: 'recognized',
    });
    const dataUrl = await library.ocrImage({ image: `data:image/png;base64,${image.toString('base64')}` });
    expect(dataUrl).toMatchObject({ text: 'hello', status: 'recognized' });
    expect(await leftovers(filesDir)).toEqual({ work: [], ocrInput: [] });
  });

  it('rejects invalid base64 and non-image data URLs', async () => {
    const { filesDir, library } = await setup();
    await expect(library.ocrImage({ image: 'not valid base64!' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await expect(library.ocrImage({ image: 'data:text/plain;base64,aGVsbG8=' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    expect(await leftovers(filesDir)).toEqual({ work: [], ocrInput: [] });
  });

  it('requires exactly one of path and image', async () => {
    const { allowedDir, filesDir, library } = await setup();
    const image = (await tinyPng()).toString('base64');
    await expect(library.ocrImage({})).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(library.ocrImage({ path: join(allowedDir, 'a.png'), image })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    expect(await leftovers(filesDir)).toEqual({ work: [], ocrInput: [] });
  });

  it('rejects inline images over 4 MiB', async () => {
    const { filesDir, library } = await setup();
    const tooBig = Buffer.alloc(4 * 1024 * 1024 + 1).toString('base64');
    await expect(library.ocrImage({ image: tooBig })).rejects.toMatchObject({
      code: 'FILE_TOO_LARGE',
    });
    expect(await leftovers(filesDir)).toEqual({ work: [], ocrInput: [] });
  });

  it('removes the temporary file after a failed OCR call', async () => {
    const { allowedDir, filesDir, library } = await setup();
    const path = join(allowedDir, 'broken.png');
    await writeFile(path, Buffer.from('not an image'));
    await expect(library.ocrImage({ path })).rejects.toMatchObject({ code: 'OCR_FAILED' });
    expect(await leftovers(filesDir)).toEqual({ work: [], ocrInput: [] });
  });

  it('reports OCR_UNAVAILABLE when models are missing and cleans up', async () => {
    const missing = () => new LibraryError('OCR_UNAVAILABLE', 'OCR language data for "eng" is missing.');
    const engine = new FakeOcrEngine([missing(), missing()]);
    const { allowedDir, filesDir, library } = await setup({}, engine);
    const path = join(allowedDir, 'image.png');
    const image = await tinyPng();
    await writeFile(path, image);

    await expect(library.ocrImage({ path })).rejects.toMatchObject({ code: 'OCR_UNAVAILABLE' });
    await expect(library.ocrImage({ image: image.toString('base64') })).rejects.toMatchObject({
      code: 'OCR_UNAVAILABLE',
    });
    expect(await leftovers(filesDir)).toEqual({ work: [], ocrInput: [] });
  });
});
