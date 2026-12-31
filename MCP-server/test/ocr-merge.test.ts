import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryError } from '../src/library/errors.ts';
import { ExtractTools, type ExtractContext, type PendingBlock } from '../src/library/extract/context.ts';
import type { ExtractedImage, Extraction, ExtractionBlock } from '../src/library/extract/index.ts';
import { isDuplicateOcrText, mergeOcr } from '../src/library/extract/ocr-merge.ts';
import { OfficePackage } from '../src/library/extract/office.ts';
import { otherWarning } from '../src/library/extract/warnings.ts';
import { Library } from '../src/library/library.ts';
import type { ExtractedSection } from '../src/library/chunker.ts';
import { OcrService, type OcrServiceConfig } from '../src/ocr/service.ts';
import type { OcrEngine } from '../src/ocr/types.ts';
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

const injected = vi.hoisted(() => ({
  image: false,
  pngBase64: '',
}));

vi.mock('../src/library/extract/index.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/library/extract/index.ts')>();
  return {
    ...actual,
    extractFile: async (
      path: Parameters<typeof actual.extractFile>[0],
      type: Parameters<typeof actual.extractFile>[1],
      signal: Parameters<typeof actual.extractFile>[2],
      options: Parameters<typeof actual.extractFile>[3],
    ) => {
      const extraction = await actual.extractFile(path, type, signal, options);
      if (!injected.image || !options?.workDir) return extraction;
      const imagePath = join(options.workDir, 'embedded.png');
      await writeFile(imagePath, Buffer.from(injected.pngBase64, 'base64'));
      const blocks: ExtractionBlock[] = [
        ...extraction.blocks,
        {
          kind: 'image',
          image: {
            path: imagePath,
            location: { kind: 'page', page: 1 },
            context: 'Scanned page',
          },
        },
      ];
      return { ...extraction, blocks };
    },
  };
});

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

let cachedPng: Buffer | undefined;

async function makePng(width = 80, height = 80): Promise<Buffer> {
  if (width === 80 && height === 80 && cachedPng) return cachedPng;
  const data = await sharp({ create: { width, height, channels: 4, background: '#ffffff' } })
    .png()
    .toBuffer();
  if (width === 80 && height === 80) cachedPng = data;
  return data;
}

async function setup(overrides: Partial<OcrServiceConfig> = {}, engine = new FakeOcrEngine(['hello'])) {
  const root = await mkdtemp(join(tmpdir(), 'ocr-merge-'));
  const workDir = join(root, 'work');
  await mkdir(workDir, { recursive: true });
  const service = new OcrService({ ...baseOcrConfig, ...overrides }, engine);
  cleanups.push(async () => {
    await service.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, workDir, service, engine };
}

function section(text: string, location: ExtractedSection['location'] = { kind: 'lines', from: 1, to: 1 }) {
  return { kind: 'section' as const, section: { text, location } };
}

async function image(
  workDir: string,
  name: string,
  overrides: Partial<ExtractedImage> = {},
): Promise<ExtractedImage> {
  const path = join(workDir, name);
  await writeFile(path, await makePng());
  return { path, location: { kind: 'lines', from: 1, to: 1 }, ...overrides };
}

describe('mergeOcr', () => {
  it('inserts OCR text at the image position in document order', async () => {
    const { workDir, service, engine } = await setup({}, new FakeOcrEngine(['scanned page']));
    const img = await image(workDir, 'scan.png');
    const nativeWarning = otherWarning('native warning');
    const extraction: Extraction = {
      blocks: [section('Before\n'), { kind: 'image', image: img }, section('After\n')],
      warnings: [nativeWarning],
    };

    const merged = await mergeOcr(extraction, {
      ocr: service,
      signal: new AbortController().signal,
    });

    expect(merged.sections.map((item) => item.text)).toEqual(['Before\n', 'scanned page\n', 'After\n']);
    expect(merged.recognizedImages).toBe(1);
    expect(merged.warnings).toEqual([
      nativeWarning,
      otherWarning('OCR read text from 1 image(s). It may contain mistakes.'),
    ]);
    expect(engine.calls).toHaveLength(1);
  });

  it('keeps the image location and context, and uses a blank line after pages and slides', async () => {
    const { workDir, service } = await setup({}, new FakeOcrEngine(['page text', 'slide text', 'row text']));
    const page = await image(workDir, 'page.png', {
      location: { kind: 'page', page: 3 },
      context: 'Scanned page',
    });
    const slide = await image(workDir, 'slide.png', { location: { kind: 'slide', slide: 2 } });
    const sheet = await image(workDir, 'sheet.png', {
      location: { kind: 'sheet', sheet: 'Data', fromRow: 1, toRow: 1 },
    });

    const merged = await mergeOcr(
      {
        blocks: [
          { kind: 'image', image: page },
          { kind: 'image', image: slide },
          { kind: 'image', image: sheet },
        ],
        warnings: [],
      },
      { ocr: service, signal: new AbortController().signal },
    );

    expect(merged.sections).toEqual([
      { text: 'page text\n\n', location: { kind: 'page', page: 3 }, context: 'Scanned page' },
      { text: 'slide text\n\n', location: { kind: 'slide', slide: 2 } },
      { text: 'row text\n', location: { kind: 'sheet', sheet: 'Data', fromRow: 1, toRow: 1 } },
    ]);
    expect('context' in merged.sections[1]!).toBe(false);
    expect(merged.recognizedImages).toBe(3);
  });

  it('warns about images with no text', async () => {
    const { workDir, service } = await setup({}, new FakeOcrEngine([''], ''));
    const img = await image(workDir, 'blank.png');

    const merged = await mergeOcr(
      { blocks: [section('Native text\n'), { kind: 'image', image: img }], warnings: [] },
      { ocr: service, signal: new AbortController().signal },
    );

    expect(merged.sections.map((item) => item.text)).toEqual(['Native text\n']);
    expect(merged.recognizedImages).toBe(0);
    expect(merged.warnings).toEqual([otherWarning('OCR found no text in 1 image(s).')]);
  });

  it('silently skips images that are too small', async () => {
    const { workDir, service, engine } = await setup();
    const path = join(workDir, 'tiny.png');
    await writeFile(path, await makePng(16, 16));

    const merged = await mergeOcr(
      {
        blocks: [
          {
            kind: 'image',
            image: { path, location: { kind: 'lines', from: 1, to: 1 } },
          },
        ],
        warnings: [],
      },
      { ocr: service, signal: new AbortController().signal },
    );

    expect(merged.sections).toEqual([]);
    expect(merged.recognizedImages).toBe(0);
    expect(merged.warnings).toEqual([]);
    expect(engine.calls).toHaveLength(0);
  });

  it('turns a per-image engine failure into a warning and keeps other text', async () => {
    const { workDir, service } = await setup({}, new FakeOcrEngine([new Error('boom')]));
    const img = await image(workDir, 'broken.png');

    const merged = await mergeOcr(
      { blocks: [section('Readable native text\n'), { kind: 'image', image: img }], warnings: [] },
      { ocr: service, signal: new AbortController().signal },
    );

    expect(merged.sections.map((item) => item.text)).toEqual(['Readable native text\n']);
    expect(merged.recognizedImages).toBe(0);
    expect(merged.warnings).toEqual([
      otherWarning('OCR could not read 1 image(s), so their text is missing.'),
    ]);
  });

  it('warns once and stops calling OCR after OCR_UNAVAILABLE when native text exists', async () => {
    const engine = new FakeOcrEngine([new LibraryError('OCR_UNAVAILABLE', 'OCR is not installed.')]);
    const { workDir, service } = await setup({}, engine);
    const first = await image(workDir, 'first.png');
    const second = await image(workDir, 'second.png');

    const merged = await mergeOcr(
      {
        blocks: [section('Native text\n'), { kind: 'image', image: first }, { kind: 'image', image: second }],
        warnings: [],
      },
      { ocr: service, signal: new AbortController().signal },
    );

    expect(merged.sections.map((item) => item.text)).toEqual(['Native text\n']);
    expect(merged.warnings).toEqual([
      otherWarning('OCR is unavailable, so text in 2 image(s) was not read.', 2),
    ]);
    expect(engine.calls).toHaveLength(1);
  });

  it('throws OCR_UNAVAILABLE when there is no text at all', async () => {
    const { workDir, service } = await setup({ enabled: false });
    const img = await image(workDir, 'scan.png');

    await expect(
      mergeOcr(
        { blocks: [{ kind: 'image', image: img }], warnings: [] },
        { ocr: service, signal: new AbortController().signal },
      ),
    ).rejects.toMatchObject({ code: 'OCR_UNAVAILABLE' });
  });

  it('drops OCR text that duplicates the native text of the same image', async () => {
    const candidate = 'the quick brown fox jumps over the lazy dog';
    expect(isDuplicateOcrText(candidate, 'The quick brown fox jumps over the lazy dog.')).toBe(true);
    expect(isDuplicateOcrText('alpha beta gamma delta epsilon', 'alpha beta gamma delta zeta')).toBe(true);
    expect(isDuplicateOcrText('too short text', 'too short text')).toBe(false);
    expect(
      isDuplicateOcrText('alpha beta gamma delta epsilon zeta', 'alpha beta gamma delta theta iota'),
    ).toBe(false);

    const { workDir, service, engine } = await setup({}, new FakeOcrEngine([candidate]));
    const img = await image(workDir, 'duplicate.png', {
      dedupeText: 'The quick brown fox jumps over the lazy dog.',
    });

    const merged = await mergeOcr(
      {
        blocks: [section('The quick brown fox jumps over the lazy dog.\n'), { kind: 'image', image: img }],
        warnings: [],
      },
      { ocr: service, signal: new AbortController().signal },
    );

    expect(merged.sections).toHaveLength(1);
    expect(merged.recognizedImages).toBe(0);
    expect(merged.warnings).toEqual([]);
    expect(engine.calls).toHaveLength(1);
  });

  it('compares OCR tokens for RTL text and punctuation', () => {
    const native = 'חשבונית 2041, סכום: 12,500 ש"ח.';
    expect(isDuplicateOcrText('חשבונית 2041 סכום 12 500 שח', native)).toBe(true);
    expect(isDuplicateOcrText('חשבונית 2042 סכום 12 500 שח', native)).toBe(false);
  });

  it('throws when the signal is aborted instead of warning', async () => {
    const { workDir, service } = await setup();
    const img = await image(workDir, 'scan.png');
    const controller = new AbortController();
    const reason = new Error('stop now');
    controller.abort(reason);

    await expect(
      mergeOcr(
        { blocks: [{ kind: 'image', image: img }], warnings: [] },
        { ocr: service, signal: controller.signal },
      ),
    ).rejects.toBe(reason);
  });

  it('reports increasing image progress', async () => {
    const { workDir, service } = await setup({}, new FakeOcrEngine([], 'text'));
    const blocks: ExtractionBlock[] = [];
    for (const name of ['a.png', 'b.png', 'c.png']) {
      blocks.push({ kind: 'image', image: await image(workDir, name) });
    }
    const progress: Array<[number, number]> = [];

    const merged = await mergeOcr(
      { blocks, warnings: [] },
      {
        ocr: service,
        signal: new AbortController().signal,
        onProgress: (done, total) => {
          progress.push([done, total]);
        },
      },
    );

    expect(merged.recognizedImages).toBe(3);
    expect(progress).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });
});

describe('OfficePackage.readBytes', () => {
  it('returns the exact bytes of a ZIP entry', async () => {
    const { root } = await setup();
    const bytes = Buffer.from([0, 1, 2, 3, 128, 200, 254, 255]);
    const path = join(root, 'sample.docx');
    await writeFile(
      path,
      Buffer.from(
        zipSync({
          'word/document.xml': strToU8('<doc/>'),
          'word/media/image1.png': bytes,
        }),
      ),
    );
    const pkg = await OfficePackage.open(path);
    try {
      expect(pkg.entrySize('word/media/image1.png')).toBe(bytes.length);
      expect(await pkg.readBytes('word/media/image1.png')).toEqual(bytes);
      expect(pkg.entrySize('word/media/missing.png')).toBeUndefined();
    } finally {
      pkg.close();
    }
  });

  it('throws when a part is missing', async () => {
    const { root } = await setup();
    const path = join(root, 'sample.docx');
    await writeFile(path, Buffer.from(zipSync({ 'word/document.xml': strToU8('<doc/>') })));
    const pkg = await OfficePackage.open(path);
    try {
      await expect(pkg.readBytes('word/media/missing.png')).rejects.toThrow('Missing part');
    } finally {
      pkg.close();
    }
  });
});

describe('ExtractTools.materialize', () => {
  const context = (workDir: string, overrides: Partial<ExtractContext> = {}): ExtractContext => ({
    workDir,
    ocrEnabled: true,
    maxImages: 100,
    maxImageBytes: 20 * 1024 * 1024,
    maxImagePixels: 25_000_000,
    minImageSide: 48,
    pdfRenderScale: 3,
    ...overrides,
  });

  it('skips an image over maxImageBytes and adds the expected warning', async () => {
    const { root, workDir } = await setup();
    const tools = new ExtractTools(context(workDir, { maxImageBytes: 4 }));

    const result = await tools.materialize([
      {
        kind: 'image',
        pending: {
          load: async () => ({ data: Buffer.from('12345') }),
          location: { kind: 'page', page: 1 },
        },
      },
    ]);

    expect(result.blocks).toEqual([]);
    expect(result.warnings).toEqual([otherWarning('1 image(s) were too large for OCR and were skipped.')]);
    expect(await readdir(workDir)).toEqual([]);
    expect(await readdir(root)).toEqual(['work']);
  });

  it('warns once when images exceed maxImages and uses numeric scratch names only', async () => {
    const { root, workDir } = await setup();
    let loads = 0;
    const block = (): PendingBlock => ({
      kind: 'image',
      pending: {
        load: async () => {
          loads++;
          return { data: Buffer.from('image') };
        },
        location: { kind: 'page', page: 1 },
        context: 'Page 1',
        dedupeText: 'native text',
      },
    });
    const tools = new ExtractTools(context(workDir, { maxImages: 2 }));

    const result = await tools.materialize([block(), block(), block(), block()]);

    expect(loads).toBe(2);
    expect(result.blocks).toEqual([
      {
        kind: 'image',
        image: {
          path: join(workDir, 'image-0001.bin'),
          location: { kind: 'page', page: 1 },
          context: 'Page 1',
          dedupeText: 'native text',
        },
      },
      {
        kind: 'image',
        image: {
          path: join(workDir, 'image-0002.bin'),
          location: { kind: 'page', page: 1 },
          context: 'Page 1',
          dedupeText: 'native text',
        },
      },
    ]);
    expect(result.warnings).toEqual([
      otherWarning('Only the first 2 image(s) were read with OCR; the rest were skipped.'),
    ]);
    expect((await readdir(workDir)).sort()).toEqual(['image-0001.bin', 'image-0002.bin']);
    expect(await readFile(join(workDir, 'image-0001.bin'), 'utf8')).toBe('image');
    expect(await readdir(root)).toEqual(['work']);
  });

  it('writes nothing and emits no image blocks when OCR is disabled', async () => {
    const { workDir } = await setup();
    let loads = 0;
    const native = section('Native text\n');
    const tools = new ExtractTools(context(workDir, { ocrEnabled: false }));

    const result = await tools.materialize([
      native,
      {
        kind: 'image',
        pending: {
          load: async () => {
            loads++;
            return { data: Buffer.from('image') };
          },
          location: { kind: 'page', page: 1 },
        },
      },
    ]);

    expect(result.blocks).toEqual([native]);
    expect(result.warnings).toEqual([]);
    expect(loads).toBe(0);
    expect(await readdir(workDir)).toEqual([]);
  });

  it('includes parser-reported too-large images in the warning', async () => {
    const { workDir } = await setup();
    const tools = new ExtractTools(context(workDir));
    tools.noteTooLarge();
    tools.noteTooLarge();

    const result = await tools.materialize([]);

    expect(result.blocks).toEqual([]);
    expect(result.warnings).toEqual([otherWarning('2 image(s) were too large for OCR and were skipped.', 2)]);
  });

  it('emits no block and warns once when a pending image fails to load', async () => {
    const { workDir } = await setup();
    const tools = new ExtractTools(context(workDir));
    const failing = (): PendingBlock => ({
      kind: 'image',
      pending: {
        load: async () => {
          throw new Error('render failed');
        },
        location: { kind: 'page', page: 1 },
      },
    });

    const result = await tools.materialize([section('Native text\n'), failing(), failing()]);

    expect(result.blocks).toEqual([section('Native text\n')]);
    expect(result.warnings).toEqual([otherWarning('Some PDF pages could not be rendered for OCR.', 2)]);
    expect(await readdir(workDir)).toEqual([]);
  });
});

describe('Library OCR merge cleanup', () => {
  async function setupLibrary(engine: OcrEngine) {
    const root = await mkdtemp(join(tmpdir(), 'ocr-merge-library-'));
    const allowedDir = join(root, 'allowed');
    const filesDir = join(root, 'files');
    await mkdir(allowedDir, { recursive: true });
    await mkdir(filesDir, { recursive: true });
    const service = new OcrService(baseOcrConfig, engine);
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
    return { allowedDir, filesDir, library };
  }

  it('merges OCR into indexed content and removes the work directory', async () => {
    injected.image = true;
    injected.pngBase64 = (await makePng()).toString('base64');
    try {
      const engine = new FakeOcrEngine([], 'Scanned words');
      const { allowedDir, filesDir, library } = await setupLibrary(engine);
      const source = join(allowedDir, 'mixed.txt');
      await writeFile(source, 'Native introduction');

      const { file } = await library.addPath(source);

      expect(file.status).toBe('ready');
      expect(file.warnings).toEqual([
        otherWarning('OCR read text from 1 image(s). It may contain mistakes.'),
      ]);
      const { sections } = await library.readSections(file.id);
      expect(sections.map((item) => item.text)).toEqual(['Native introduction', 'Scanned words\n\n']);
      expect(await readdir(filesDir)).not.toContain('work');
      await expect(readdir(join(filesDir, 'work'))).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readdir(join(filesDir, 'ocr-input')).catch(() => [])).resolves.toEqual([]);
    } finally {
      injected.image = false;
      injected.pngBase64 = '';
    }
  });

  it('removes the work directory when OCR fails and no text remains', async () => {
    injected.image = true;
    injected.pngBase64 = (await makePng()).toString('base64');
    try {
      const engine = new FakeOcrEngine([new LibraryError('OCR_UNAVAILABLE', 'OCR is off.')]);
      const { allowedDir, filesDir, library } = await setupLibrary(engine);
      const source = join(allowedDir, 'empty.txt');
      await writeFile(source, '');

      await expect(library.addPath(source)).rejects.toMatchObject({ code: 'OCR_UNAVAILABLE' });

      expect(await readdir(filesDir)).not.toContain('work');
      await expect(readdir(join(filesDir, 'work'))).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readdir(join(filesDir, 'ocr-input')).catch(() => [])).resolves.toEqual([]);
    } finally {
      injected.image = false;
      injected.pngBase64 = '';
    }
  });
});
