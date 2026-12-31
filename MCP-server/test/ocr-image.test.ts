import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LibraryError } from '../src/library/errors.ts';
import { prepareImage } from '../src/ocr/image.ts';
import { FakeEmbedder, startApp, tempFolder, type TestApp } from './helpers/app.ts';
import { FakeOcrEngine } from './helpers/ocr.ts';

const defaults = { maxImagePixels: 25_000_000, minImageSide: 48, enforceMinSide: false };

async function png(width: number, height: number, background: string): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background } })
    .png()
    .toBuffer();
}

describe('prepareImage', () => {
  it('returns ready PNG bytes with expected dimensions', async () => {
    const result = await prepareImage({ data: await png(80, 80, '#ffffff') }, defaults);
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.data.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(result.width).toBe(160);
    expect(result.height).toBe(160);
  });

  it('skips tiny images when enforceMinSide is true and accepts them otherwise', async () => {
    const data = await png(10, 10, '#ffffff');
    await expect(prepareImage({ data }, { ...defaults, enforceMinSide: true })).resolves.toEqual({
      kind: 'skipped',
      reason: 'too-small',
    });
    await expect(prepareImage({ data }, defaults)).resolves.toMatchObject({ kind: 'ready' });
  });

  it('flattens transparency onto white', async () => {
    const transparent = await sharp({
      create: { width: 30, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const result = await prepareImage({ data: transparent }, defaults);
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    const stats = await sharp(result.data).stats();
    expect(stats.channels[0]?.mean ?? 0).toBeGreaterThan(240);
  });

  it('rejects corrupt bytes', async () => {
    await expect(prepareImage({ data: Buffer.from('not an image') }, defaults)).rejects.toMatchObject({
      code: 'OCR_FAILED',
    });
  });

  it('rejects unsupported SVG input', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
    await expect(prepareImage({ data: svg }, defaults)).rejects.toMatchObject({ code: 'OCR_FAILED' });
  });

  it('rejects images exceeding maxImagePixels', async () => {
    const data = await png(20, 20, '#ffffff');
    await expect(prepareImage({ data }, { ...defaults, maxImagePixels: 100 })).rejects.toMatchObject({
      code: 'OCR_FAILED',
    });
  });

  it('upscales small images 2x', async () => {
    const result = await prepareImage({ data: await png(100, 100, '#ffffff') }, defaults);
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.width).toBe(200);
    expect(result.height).toBe(200);
  });

  it('accepts raw RGBA bytes with metadata', async () => {
    const data = Buffer.alloc(8 * 8 * 4, 255);
    const result = await prepareImage(
      { data, raw: { width: 8, height: 8, channels: 4, encoding: 'gzip' } },
      defaults,
    );
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.width).toBe(16);
    expect(result.height).toBe(16);
  });
});

describe('ocr_image tool', () => {
  let app: TestApp;
  let allowed: { path: string; remove: () => Promise<void> };
  let outside: { path: string; remove: () => Promise<void> };
  let image: Buffer;
  let imagePath: string;

  beforeAll(async () => {
    allowed = await tempFolder();
    outside = await tempFolder();
    image = await png(16, 16, '#ffffff');
    imagePath = join(allowed.path, 'image.png');
    await writeFile(imagePath, image);
    await writeFile(join(outside.path, 'image.png'), image);
    app = await startApp(
      { allowedFolders: [allowed.path] },
      new FakeEmbedder(),
      undefined,
      undefined,
      undefined,
      new FakeOcrEngine([], 'recognized text'),
    );
  });

  afterAll(async () => {
    await app.close();
    await allowed.remove();
    await outside.remove();
  });

  it('returns structured OCR output from an inline image and leaves the library empty', async () => {
    const result = await app.tool('ocr_image', { image: image.toString('base64') });
    expect(result.error).toBeNull();
    expect(result.data).toEqual({
      text: 'recognized text',
      confidence: 92,
      languages: ['heb', 'eng'],
    });
    expect((await app.tool('list_files')).data).toMatchObject({ files: [], total: 0 });
    expect(await app.workLeftovers()).toEqual([]);
    expect(await app.ocrInputLeftovers()).toEqual([]);
  });

  it('accepts an image data URL', async () => {
    const result = await app.tool('ocr_image', {
      image: `data:image/png;base64,${image.toString('base64')}`,
    });
    expect(result.error).toBeNull();
    expect(result.data).toEqual({
      text: 'recognized text',
      confidence: 92,
      languages: ['heb', 'eng'],
    });
    expect(await app.ocrInputLeftovers()).toEqual([]);
  });

  it('reads an image from an allowed folder and removes the temporary copy', async () => {
    const result = await app.tool('ocr_image', { path: imagePath });
    expect(result.error).toBeNull();
    expect(result.data).toEqual({
      text: 'recognized text',
      confidence: 92,
      languages: ['heb', 'eng'],
    });
    expect(await app.workLeftovers()).toEqual([]);
    expect(await app.ocrInputLeftovers()).toEqual([]);
  });

  it('reports giving both path and image as an MCP error', async () => {
    const result = await app.tool('ocr_image', {
      path: imagePath,
      image: image.toString('base64'),
    });
    expect(result.error).toContain('INVALID_INPUT');
  });

  it('reports a path outside allowed folders as an MCP error', async () => {
    const result = await app.tool('ocr_image', { path: join(outside.path, 'image.png') });
    expect(result.error).toContain('PATH_NOT_ALLOWED');
    expect(await app.ocrInputLeftovers()).toEqual([]);
  });

  it('reports OCR_UNAVAILABLE when models are missing', async () => {
    const missingApp = await startApp(
      { allowedFolders: [allowed.path] },
      new FakeEmbedder(),
      undefined,
      undefined,
      undefined,
      new FakeOcrEngine([new LibraryError('OCR_UNAVAILABLE', 'OCR language data for "eng" is missing.')]),
    );
    try {
      const result = await missingApp.tool('ocr_image', { image: image.toString('base64') });
      expect(result.error).toContain('OCR_UNAVAILABLE');
      expect(await missingApp.ocrInputLeftovers()).toEqual([]);
    } finally {
      await missingApp.close();
    }
  });
});
