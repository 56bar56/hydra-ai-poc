import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import * as docx from 'docx';
import ExcelJS from 'exceljs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import pptxgenModule from 'pptxgenjs';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import type { OcrLanguage } from '../src/config.ts';
import { LibraryError } from '../src/library/errors.ts';
import { extractFile } from '../src/library/extract/index.ts';
import type { OcrEngine, OcrEngineResult } from '../src/ocr/types.ts';
import { FakeEmbedder, startApp, type TestApp } from './helpers/app.ts';
import { renderPdfPageToPng } from './helpers/images.ts';
import { FakeOcrEngine } from './helpers/ocr.ts';
import { makePdf, makeScannedPdf, makeTextAndImagePdf } from './helpers/pdf.ts';

// The types of this package describe its CommonJS build.
const Presentation = pptxgenModule as unknown as typeof pptxgenModule.default;

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function setup(
  config: Record<string, unknown> = {},
  engine = new FakeOcrEngine(['First scan', 'Second scan', 'Third scan']),
) {
  const app = await startApp(config, new FakeEmbedder(), undefined, undefined, undefined, engine);
  cleanups.push(() => app.close());
  return { app, engine };
}

async function makePng(width: number, height: number, background: string): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background } })
    .png()
    .toBuffer();
}

async function makeDocument(): Promise<Buffer> {
  const images = await Promise.all([
    makePng(80, 80, '#ffffff'),
    makePng(81, 80, '#eeeeee'),
    makePng(82, 80, '#dddddd'),
  ]);
  const image = (data: Buffer) =>
    new docx.ImageRun({ type: 'png', data, transformation: { width: 80, height: 80 } });

  return docx.Packer.toBuffer(
    new docx.Document({
      sections: [
        {
          children: [
            new docx.Paragraph('Opening paragraph'),
            new docx.Paragraph({
              children: [new docx.TextRun('Before image'), image(images[0]!)],
            }),
            new docx.Paragraph({ children: [image(images[1]!)] }),
            new docx.Table({
              rows: [
                new docx.TableRow({
                  children: [
                    new docx.TableCell({ children: [new docx.Paragraph('Cell text')] }),
                    new docx.TableCell({
                      children: [new docx.Paragraph({ children: [image(images[2]!)] })],
                    }),
                  ],
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
}

async function makeImageOnlyDocument(data?: Buffer): Promise<Buffer> {
  const image = data ?? (await makePng(80, 80, '#ffffff'));
  return docx.Packer.toBuffer(
    new docx.Document({
      sections: [
        {
          children: [
            new docx.Paragraph({
              children: [
                new docx.ImageRun({ type: 'png', data: image, transformation: { width: 80, height: 80 } }),
              ],
            }),
          ],
        },
      ],
    }),
  );
}

async function search(app: TestApp, query: string, fileId: string) {
  const { data } = await app.tool('search_files', { query, limit: 20 });
  return data.results.filter((hit: { file_id: string }) => hit.file_id === fileId);
}

async function expectNoWorkDir(app: TestApp) {
  // The job is marked ready just before its cleanup finishes, so wait for the work folder to go.
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      await readdir(join(app.filesDir, 'work'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        expect(await readdir(app.filesDir)).not.toContain('work');
        expect(await app.workLeftovers()).toEqual([]);
        expect(await app.ocrInputLeftovers()).toEqual([]);
        return;
      }
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('The work directory was not removed');
}

class BlockingOcrEngine implements OcrEngine {
  readonly started: Promise<void>;
  #markStarted!: () => void;
  aborted = false;
  closed = 0;
  calls = 0;

  constructor() {
    this.started = new Promise((resolve) => {
      this.#markStarted = resolve;
    });
  }

  recognize(_png: Buffer, _languages: readonly OcrLanguage[], signal: AbortSignal): Promise<OcrEngineResult> {
    this.calls += 1;
    this.#markStarted();
    return new Promise((_, reject) => {
      const stop = () => {
        this.aborted = true;
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
    });
  }

  async close(): Promise<void> {
    this.closed += 1;
  }
}

async function finishWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Shutdown did not finish')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function makePresentation(): Promise<Buffer> {
  const images = await Promise.all([makePng(80, 80, '#ffffff'), makePng(81, 80, '#eeeeee')]);
  const image = (data: Buffer) => `image/png;base64,${data.toString('base64')}`;
  const deck = new Presentation();
  const first = deck.addSlide();
  first.addText('Slide one', { x: 1, y: 1 });
  first.addImage({ data: image(images[0]!), x: 2, y: 2, w: 1, h: 1 });
  const second = deck.addSlide();
  second.addImage({ data: image(images[1]!), x: 1, y: 1, w: 1, h: 1 });
  const third = deck.addSlide();
  third.addText('Closing slide', { x: 1, y: 1 });
  third.addNotes('Speaker note text');
  return (await deck.write({ outputType: 'nodebuffer' })) as Buffer;
}

describe('DOCX images', () => {
  it('keeps stable paragraph numbers for paragraphs, image-only paragraphs and table rows', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ocr-docx-locations-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const workDir = join(root, 'work');
    const path = join(root, 'mixed.docx');
    await mkdir(workDir, { recursive: true });
    await writeFile(path, await makeDocument());

    const extraction = await extractFile(path, 'docx', new AbortController().signal, {
      workDir,
      ocrEnabled: true,
    });

    expect(
      extraction.blocks.map((block) => ({
        kind: block.kind,
        text: block.kind === 'section' ? block.section.text : undefined,
        paragraph:
          block.kind === 'section'
            ? block.section.location.kind === 'section'
              ? block.section.location.fromParagraph
              : undefined
            : block.image.location.kind === 'section'
              ? block.image.location.fromParagraph
              : undefined,
      })),
    ).toEqual([
      { kind: 'section', text: 'Opening paragraph\n', paragraph: 1 },
      { kind: 'section', text: 'Before image\n', paragraph: 2 },
      { kind: 'image', text: undefined, paragraph: 2 },
      { kind: 'image', text: undefined, paragraph: 3 },
      { kind: 'section', text: 'Cell text | \n', paragraph: 4 },
      { kind: 'image', text: undefined, paragraph: 4 },
    ]);
  });

  it('reads images in paragraph and table order with OCR text', async () => {
    const { app } = await setup();

    const file = await app.addUpload('mixed.docx', await makeDocument());

    expect(file).toMatchObject({ status: 'ready', type: 'docx' });
    expect(file.warnings).toEqual(['OCR read text from 3 image(s). It may contain mistakes.']);
    expect(await app.readAll(file.id)).toBe(
      'Opening paragraph\nBefore image\nFirst scan\nSecond scan\nCell text | \nThird scan\n',
    );

    const [hit] = await search(app, 'Second scan', file.id);
    expect(hit).toBeDefined();
    expect(hit.location).toMatchObject({
      kind: 'section',
      from_paragraph: expect.any(Number),
      to_paragraph: expect.any(Number),
    });
    expect(hit.location.from_paragraph).toBeGreaterThan(0);
    expect(hit.location.to_paragraph).toBeGreaterThanOrEqual(hit.location.from_paragraph);
    await expectNoWorkDir(app);
  });

  it('does not OCR images when OCR is disabled', async () => {
    const { app, engine } = await setup({ ocr: { enabled: false } });

    const file = await app.addUpload('mixed.docx', await makeDocument());

    expect(file).toMatchObject({ status: 'ready', type: 'docx' });
    expect(file.warnings).toEqual([]);
    expect(await app.readAll(file.id)).toBe('Opening paragraph\nBefore image\nCell text | \n');
    expect(engine.calls).toHaveLength(0);
    await expectNoWorkDir(app);
  });

  it('keeps the document ready when one image fails OCR', async () => {
    const { app } = await setup(
      {},
      new FakeOcrEngine([
        new LibraryError('OCR_FAILED', 'This image could not be read.'),
        'Second scan',
        'Third scan',
      ]),
    );

    const file = await app.addUpload('mixed.docx', await makeDocument());

    expect(file).toMatchObject({ status: 'ready', type: 'docx' });
    expect(file.warnings).toEqual([
      'OCR read text from 2 image(s). It may contain mistakes.',
      'OCR could not read 1 image(s), so their text is missing.',
    ]);
    expect(await app.readAll(file.id)).toBe(
      'Opening paragraph\nBefore image\nSecond scan\nCell text | \nThird scan\n',
    );
    await expectNoWorkDir(app);
  });

  it('fails an image-only document with OCR_UNAVAILABLE when OCR models are missing', async () => {
    const { app, engine } = await setup(
      {},
      new FakeOcrEngine([new LibraryError('OCR_UNAVAILABLE', 'OCR language data for "eng" is missing.')]),
    );

    const file = await app.addUpload('scan.docx', await makeImageOnlyDocument());

    expect(file).toMatchObject({
      status: 'failed',
      error: { code: 'OCR_UNAVAILABLE', message: expect.stringContaining('missing') },
    });
    expect(engine.calls).toHaveLength(1);
    await expectNoWorkDir(app);
  });

  it('keeps native text and warns when OCR models are missing', async () => {
    const { app, engine } = await setup(
      {},
      new FakeOcrEngine([new LibraryError('OCR_UNAVAILABLE', 'OCR language data for "eng" is missing.')]),
    );

    const file = await app.addUpload('mixed.docx', await makeDocument());

    expect(file).toMatchObject({
      status: 'ready',
      type: 'docx',
      warnings: ['OCR is unavailable, so text in 3 image(s) was not read.'],
    });
    expect(await app.readAll(file.id)).toBe('Opening paragraph\nBefore image\nCell text | \n');
    expect(engine.calls).toHaveLength(1);
    await expectNoWorkDir(app);
  });

  it('skips an embedded image over maxImageBytes and adds the warning', async () => {
    const { app, engine } = await setup({ ocr: { maxImageBytes: 1024 * 1024 } });
    const raw = randomBytes(600 * 600 * 3);
    const large = await sharp(raw, { raw: { width: 600, height: 600, channels: 3 } })
      .png()
      .toBuffer();
    expect(large.length).toBeGreaterThan(1024 * 1024);
    const data = await docx.Packer.toBuffer(
      new docx.Document({
        sections: [
          {
            children: [
              new docx.Paragraph('Native text'),
              new docx.Paragraph({
                children: [
                  new docx.ImageRun({
                    type: 'png',
                    data: large,
                    transformation: { width: 600, height: 600 },
                  }),
                ],
              }),
            ],
          },
        ],
      }),
    );

    const file = await app.addUpload('large-image.docx', data);

    expect(file).toMatchObject({
      status: 'ready',
      type: 'docx',
      warnings: ['1 image(s) were too large for OCR and were skipped.'],
    });
    expect(await app.readAll(file.id)).toBe('Native text\n');
    expect(engine.calls).toHaveLength(0);
    await expectNoWorkDir(app);
  });
});

describe('PPTX images', () => {
  it('reads images in slide order with slide locations', async () => {
    const { app } = await setup();

    const file = await app.addUpload('deck.pptx', await makePresentation());

    expect(file).toMatchObject({ status: 'ready', type: 'pptx' });
    expect(file.warnings).toEqual(['OCR read text from 2 image(s). It may contain mistakes.']);
    expect(await app.readAll(file.id)).toBe(
      'Slide one\n\nFirst scan\n\nSecond scan\n\nClosing slide\n\nSpeaker notes:\nSpeaker note text\n\n',
    );

    const [firstHit] = await search(app, 'First scan', file.id);
    expect(firstHit!.location).toEqual({ kind: 'slide', label: 'slide 1', slide: 1 });
    const [secondHit] = await search(app, 'Second scan', file.id);
    expect(secondHit!.location).toEqual({ kind: 'slide', label: 'slide 2', slide: 2 });
    await expectNoWorkDir(app);
  });

  it('uses the order shown in PowerPoint for slide images, not ZIP file names', async () => {
    const { app } = await setup();
    const parts = unzipSync(new Uint8Array(await makePresentation()));
    const xml = strFromU8(parts['ppt/presentation.xml']!);
    const [, before, list, after] = /^([\s\S]*<p:sldIdLst>)([\s\S]*?)(<\/p:sldIdLst>[\s\S]*)$/.exec(xml)!;
    const ids = list!.match(/<p:sldId [^>]*>/g)!;
    parts['ppt/presentation.xml'] = strToU8(before! + ids[2] + ids[0] + ids[1] + after);

    const file = await app.addUpload('reordered.pptx', zipSync(parts));

    expect(file).toMatchObject({ status: 'ready', type: 'pptx' });
    expect(await app.readAll(file.id)).toBe(
      'Closing slide\n\nSpeaker notes:\nSpeaker note text\n\nSlide one\n\nFirst scan\n\nSecond scan\n\n',
    );
    expect((await search(app, 'First scan', file.id))[0]!.location).toEqual({
      kind: 'slide',
      label: 'slide 2',
      slide: 2,
    });
    expect((await search(app, 'Second scan', file.id))[0]!.location).toEqual({
      kind: 'slide',
      label: 'slide 3',
      slide: 3,
    });
    await expectNoWorkDir(app);
  });
});

describe('XLSX images', () => {
  const toFile = async (build: (book: ExcelJS.Workbook) => void) => {
    const book = new ExcelJS.Workbook();
    build(book);
    return Buffer.from(await book.xlsx.writeBuffer());
  };
  const addPng = (book: ExcelJS.Workbook, data: Buffer) =>
    book.addImage({
      buffer: data as unknown as NonNullable<ExcelJS.Image['buffer']>,
      extension: 'png',
    });

  it('anchors worksheet images at their sheet row and uses the first text row as header', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ocr-xlsx-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const workDir = join(root, 'work');
    await mkdir(workDir, { recursive: true });
    const image = await makePng(80, 80, '#ffffff');
    const data = await toFile((book) => {
      const sheet = book.addWorksheet('Budget');
      sheet.getCell('A1').value = 'Header';
      sheet.getCell('A3').value = 'Footer';
      const imageId = addPng(book, image);
      sheet.addImage(imageId, 'B2:C3');
    });
    const path = join(root, 'budget.xlsx');
    await writeFile(path, data);

    const extraction = await extractFile(path, 'xlsx', new AbortController().signal, {
      workDir,
      ocrEnabled: true,
    });

    expect(extraction.blocks.map((block) => block.kind)).toEqual(['section', 'image', 'section']);
    expect(extraction.blocks[0]).toMatchObject({
      kind: 'section',
      section: {
        text: 'Header\n',
        location: { kind: 'sheet', sheet: 'Budget', fromRow: 1, toRow: 1 },
      },
    });
    const imageBlock = extraction.blocks[1]!;
    expect(imageBlock.kind).toBe('image');
    if (imageBlock.kind === 'image') {
      expect(imageBlock.image.location).toEqual({
        kind: 'sheet',
        sheet: 'Budget',
        fromRow: 2,
        toRow: 2,
      });
      expect(imageBlock.image.context).toBe('Header');
    }
    expect(extraction.blocks[2]).toMatchObject({
      kind: 'section',
      section: {
        text: 'Footer\n',
        location: { kind: 'sheet', sheet: 'Budget', fromRow: 3, toRow: 3 },
      },
    });
  });

  it('reads worksheet text and image OCR in row order', async () => {
    const { app } = await setup({}, new FakeOcrEngine(['Scanned row two']));
    const image = await makePng(80, 80, '#ffffff');
    const data = await toFile((book) => {
      const sheet = book.addWorksheet('Budget');
      sheet.getCell('A1').value = 'Header';
      sheet.getCell('A3').value = 'Footer';
      const imageId = addPng(book, image);
      sheet.addImage(imageId, 'B2:C3');
    });

    const file = await app.addUpload('budget.xlsx', data);

    expect(file).toMatchObject({
      status: 'ready',
      type: 'xlsx',
      warnings: ['OCR read text from 1 image(s). It may contain mistakes.'],
    });
    expect(await app.readAll(file.id)).toBe('Header\nScanned row two\nFooter\n');
    await expectNoWorkDir(app);
  });

  it('puts text before images on the same row and keeps drawing XML order', async () => {
    const { app } = await setup({}, new FakeOcrEngine(['First drawing', 'Second drawing']));
    const image = await makePng(80, 80, '#ffffff');
    const data = await toFile((book) => {
      const sheet = book.addWorksheet('Rows');
      sheet.getCell('A1').value = 'Header';
      sheet.getCell('A2').value = 'Row two text';
      sheet.getCell('A4').value = 'Footer';
      const imageId = addPng(book, image);
      sheet.addImage(imageId, 'B2:C2');
      sheet.addImage(imageId, { tl: { col: 3, row: 1 }, ext: { width: 80, height: 80 } });
    });

    const file = await app.addUpload('rows.xlsx', data);

    expect(file).toMatchObject({ status: 'ready', type: 'xlsx' });
    expect(await app.readAll(file.id)).toBe('Header\nRow two text\nFirst drawing\nSecond drawing\nFooter\n');
    await expectNoWorkDir(app);
  });

  it('creates an OCR section at the anchored row for an image-only sheet and keeps sheet order', async () => {
    const { app } = await setup({}, new FakeOcrEngine(['Picture scan', 'Summary scan']));
    const image = await makePng(80, 80, '#ffffff');
    const data = await toFile((book) => {
      const pictures = book.addWorksheet('Pictures');
      const imageId = addPng(book, image);
      pictures.addImage(imageId, 'B2:C3');
      const summary = book.addWorksheet('Summary');
      summary.getCell('A1').value = 'Summary header';
      summary.getCell('A3').value = 'Summary middle';
      summary.getCell('A5').value = 'Summary end';
      summary.addImage(imageId, { tl: { col: 1, row: 3 }, ext: { width: 80, height: 80 } });
    });

    const file = await app.addUpload('sheets.xlsx', data);

    expect(file).toMatchObject({
      status: 'ready',
      type: 'xlsx',
      warnings: ['OCR read text from 2 image(s). It may contain mistakes.'],
    });
    expect(await app.readAll(file.id)).toBe(
      'Picture scan\nSummary header\nSummary middle\nSummary scan\nSummary end\n',
    );
    const [hit] = await search(app, 'Picture scan', file.id);
    expect(hit!.location).toEqual({
      kind: 'sheet',
      label: 'sheet "Pictures", row 2',
      sheet: 'Pictures',
      from_row: 2,
      to_row: 2,
    });
    await expectNoWorkDir(app);
  });

  it('places an absoluteAnchor image on the first row', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ocr-xlsx-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const workDir = join(root, 'work');
    await mkdir(workDir, { recursive: true });
    const image = await makePng(80, 80, '#ffffff');
    const data = await toFile((book) => {
      const sheet = book.addWorksheet('Floating');
      sheet.getCell('A2').value = 'Body row';
      const imageId = addPng(book, image);
      sheet.addImage(imageId, { tl: { col: 1, row: 4 }, ext: { width: 80, height: 80 } });
    });
    const parts = unzipSync(new Uint8Array(data));
    const drawing = strFromU8(parts['xl/drawings/drawing1.xml']!);
    parts['xl/drawings/drawing1.xml'] = strToU8(
      drawing
        .replace(/<xdr:oneCellAnchor[^>]*>/, '<xdr:absoluteAnchor>')
        .replace(/<xdr:from>[\s\S]*?<\/xdr:from>/, '<xdr:pos x="0" y="0"/>')
        .replace(/<\/xdr:oneCellAnchor>/, '</xdr:absoluteAnchor>'),
    );
    const path = join(root, 'floating.xlsx');
    await writeFile(path, zipSync(parts));

    const extraction = await extractFile(path, 'xlsx', new AbortController().signal, {
      workDir,
      ocrEnabled: true,
    });

    expect(extraction.blocks.map((block) => block.kind)).toEqual(['image', 'section']);
    const imageBlock = extraction.blocks[0]!;
    expect(imageBlock.kind).toBe('image');
    if (imageBlock.kind === 'image') {
      expect(imageBlock.image.location).toEqual({
        kind: 'sheet',
        sheet: 'Floating',
        fromRow: 1,
        toRow: 1,
      });
    }
  });
});

describe('PDF OCR', () => {
  let invoiceImage: Buffer | undefined;
  const scannedInvoice = async (text = 'Invoice 2041'): Promise<Buffer> => {
    if (text === 'Invoice 2041') {
      invoiceImage ??= await renderPdfPageToPng(makePdf([text]), 0, 2);
      return invoiceImage;
    }
    return renderPdfPageToPng(makePdf([text]), 0, 2);
  };

  it('renders scanned pages as gzipped raw RGBA and caps the render scale', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ocr-pdf-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const workDir = join(root, 'work');
    await mkdir(workDir, { recursive: true });
    const path = join(root, 'scanned.pdf');
    await writeFile(path, await makeScannedPdf(await scannedInvoice()));

    const extraction = await extractFile(path, 'pdf', new AbortController().signal, {
      workDir,
      ocrEnabled: true,
      maxImagePixels: 100_000,
      pdfRenderScale: 3,
    });

    expect(extraction.warnings).toEqual([]);
    expect(extraction.blocks).toHaveLength(1);
    const block = extraction.blocks[0]!;
    expect(block.kind).toBe('image');
    if (block.kind !== 'image') return;
    expect(block.image.location).toEqual({ kind: 'page', page: 1 });
    const raw = block.image.raw!;
    expect(raw).toMatchObject({ channels: 4, encoding: 'gzip' });
    expect(raw.width * raw.height).toBeLessThanOrEqual(100_000);
    expect(raw.width).toBeLessThan(Math.floor(612 * 3));
    const bytes = gunzipSync(await readFile(block.image.path));
    expect(bytes.length).toBe(raw.width * raw.height * 4);
  });

  it('makes scanned PDF pages searchable with page locations and no old scanned warning', async () => {
    const { app, engine } = await setup(
      { ocr: { pdfRenderScale: 1 } },
      new FakeOcrEngine(['Scanned invoice 2041', 'Scanned page two']),
    );
    const image = await scannedInvoice();
    const scanned = await makeScannedPdf([image, image]);

    const file = await app.addUpload('scanned.pdf', scanned);

    expect(file).toMatchObject({
      status: 'ready',
      type: 'pdf',
      warnings: ['OCR read text from 2 image(s). It may contain mistakes.'],
    });
    expect(await app.readAll(file.id)).toBe('Scanned invoice 2041\n\nScanned page two\n\n');
    expect((await search(app, 'invoice 2041', file.id))[0]!.location).toEqual({
      kind: 'page',
      label: 'page 1',
      page: 1,
    });
    expect((await search(app, 'page two', file.id))[0]!.location).toEqual({
      kind: 'page',
      label: 'page 2',
      page: 2,
    });
    const { data } = await app.tool('read_file', { file_id: file.id });
    expect(data.total_pages).toBe(1);
    expect(data.from).toMatchObject({ kind: 'page', page: 1 });
    expect(data.to).toMatchObject({ kind: 'page', page: 2 });
    expect(engine.calls).toHaveLength(2);
    await expectNoWorkDir(app);
  });

  it('fails a scanned PDF when OCR is disabled and keeps the scanned message', async () => {
    const { app, engine } = await setup({ ocr: { enabled: false } });
    const scanned = await makeScannedPdf(await scannedInvoice());

    const file = await app.addUpload('scanned.pdf', scanned);

    expect(file).toMatchObject({
      status: 'failed',
      error: { code: 'NO_TEXT_FOUND', message: expect.stringContaining('scanned') },
    });
    expect(engine.calls).toHaveLength(0);
    await expectNoWorkDir(app);
  });

  it('keeps the old empty-page warning when OCR is disabled', async () => {
    const { app } = await setup({ ocr: { enabled: false } });

    const file = await app.addUpload(
      'mixed.pdf',
      makePdf(['Native first page', { draw: '100 100 300 300 re f' }]),
    );

    expect(file).toMatchObject({ status: 'ready', type: 'pdf' });
    expect(file.warnings).toEqual(['No text on 1 page(s), which may be scanned: page 2']);
    expect(await app.readAll(file.id)).toBe('Native first page\n\n');
    await expectNoWorkDir(app);
  });

  it('fails a scanned PDF when OCR finds no text', async () => {
    const { app, engine } = await setup({ ocr: { pdfRenderScale: 1 } }, new FakeOcrEngine([], ''));
    const scanned = await makeScannedPdf(await scannedInvoice());

    const file = await app.addUpload('blank-scan.pdf', scanned);

    expect(file).toMatchObject({
      status: 'failed',
      error: { code: 'NO_TEXT_FOUND', message: expect.stringContaining('scanned') },
    });
    expect(engine.calls).toHaveLength(1);
    await expectNoWorkDir(app);
  });

  it('keeps page locations when native text pages and scanned pages are mixed', async () => {
    const { app, engine } = await setup(
      { ocr: { pdfRenderScale: 1 } },
      new FakeOcrEngine(['Scanned invoice 2041']),
    );
    const image = await scannedInvoice();
    const mixed = await makeScannedPdf(['Native first page', image]);

    const file = await app.addUpload('mixed.pdf', mixed);

    expect(file).toMatchObject({
      status: 'ready',
      type: 'pdf',
      warnings: ['OCR read text from 1 image(s). It may contain mistakes.'],
    });
    expect(await app.readAll(file.id)).toBe('Native first page\n\nScanned invoice 2041\n\n');
    expect((await search(app, 'Native first page', file.id))[0]!.location).toEqual({
      kind: 'page',
      label: 'page 1',
      page: 1,
    });
    expect((await search(app, 'Scanned invoice 2041', file.id))[0]!.location).toEqual({
      kind: 'page',
      label: 'page 2',
      page: 2,
    });
    expect(engine.calls).toHaveLength(1);
    await expectNoWorkDir(app);
  });
});

describe('PDF images on pages with text', () => {
  let embedded: Buffer | undefined;
  const embeddedImage = async () => {
    embedded ??= await makePng(80, 80, '#ffffff');
    return embedded;
  };

  it('adds image blocks after native text with page location, raw metadata and dedupe text', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ocr-pdf-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const workDir = join(root, 'work');
    await mkdir(workDir, { recursive: true });
    const path = join(root, 'mixed.pdf');
    await writeFile(
      path,
      await makeTextAndImagePdf({ text: 'Native page text', image: await embeddedImage() }),
    );

    const extraction = await extractFile(path, 'pdf', new AbortController().signal, {
      workDir,
      ocrEnabled: true,
    });

    expect(extraction.blocks.map((block) => block.kind)).toEqual(['section', 'image']);
    expect(extraction.blocks[0]).toMatchObject({
      kind: 'section',
      section: { text: 'Native page text\n\n', location: { kind: 'page', page: 1 } },
    });
    const block = extraction.blocks[1]!;
    expect(block.kind).toBe('image');
    if (block.kind !== 'image') return;
    expect(block.image.location).toEqual({ kind: 'page', page: 1 });
    expect(block.image.dedupeText).toBe('Native page text');
    expect(block.image.raw).toEqual({ width: 80, height: 80, channels: 4, encoding: 'gzip' });
    const raw = gunzipSync(await readFile(block.image.path));
    expect(raw.length).toBe(80 * 80 * 4);
  });

  it('reads an image on a page with native text and keeps the page location', async () => {
    const { app, engine } = await setup({}, new FakeOcrEngine(['Picture caption text']));
    const pdf = await makeTextAndImagePdf([
      { text: 'First page only' },
      { text: 'Native page text', image: await embeddedImage() },
    ]);

    const file = await app.addUpload('mixed-page.pdf', pdf);

    expect(file).toMatchObject({
      status: 'ready',
      type: 'pdf',
      warnings: ['OCR read text from 1 image(s). It may contain mistakes.'],
    });
    expect(await app.readAll(file.id)).toBe(
      'First page only\n\nNative page text\n\nPicture caption text\n\n',
    );
    expect((await search(app, 'Picture caption text', file.id))[0]!.location).toEqual({
      kind: 'page',
      label: 'page 2',
      page: 2,
    });
    expect(engine.calls).toHaveLength(1);
    await expectNoWorkDir(app);
  });

  it('drops OCR text that duplicates the native text of the page', async () => {
    const native = 'Invoice total for March 2041';
    const { app, engine } = await setup({}, new FakeOcrEngine([native]));
    const pdf = await makeTextAndImagePdf({ text: native, image: await embeddedImage() });

    const file = await app.addUpload('searchable.pdf', pdf);

    expect(file).toMatchObject({ status: 'ready', type: 'pdf', warnings: [] });
    expect(await app.readAll(file.id)).toBe('Invoice total for March 2041\n\n');
    expect(engine.calls).toHaveLength(1);
    await expectNoWorkDir(app);
  });

  it('skips images smaller than the minimum side without asking OCR', async () => {
    const { app, engine } = await setup({}, new FakeOcrEngine(['Should not be read']));
    const tiny = await makePng(16, 16, '#ffffff');
    const pdf = await makeTextAndImagePdf({ text: 'Native text with tiny icon', image: tiny });

    const file = await app.addUpload('tiny.pdf', pdf);

    expect(file).toMatchObject({ status: 'ready', type: 'pdf', warnings: [] });
    expect(await app.readAll(file.id)).toBe('Native text with tiny icon\n\n');
    expect(engine.calls).toHaveLength(0);
    await expectNoWorkDir(app);
  });

  it('applies the document image limit across page images and scanned page renders', async () => {
    const { app, engine } = await setup(
      { ocr: { maxImagesPerDocument: 1, pdfRenderScale: 1 } },
      new FakeOcrEngine(['Native image text', 'Scanned page text']),
    );
    const pdf = await makeTextAndImagePdf([
      { text: 'Native page', image: await embeddedImage() },
      { image: await embeddedImage() },
    ]);

    const file = await app.addUpload('limited.pdf', pdf);

    expect(file).toMatchObject({
      status: 'ready',
      type: 'pdf',
      warnings: [
        'Only the first 1 image(s) were read with OCR; the rest were skipped.',
        'OCR read text from 1 image(s). It may contain mistakes.',
      ],
    });
    expect(await app.readAll(file.id)).toBe('Native page\n\nNative image text\n\n');
    expect(engine.calls).toHaveLength(1);
    await expectNoWorkDir(app);
  });

  it('warns once when images on text pages fail to render', async () => {
    const { app, engine } = await setup({}, new FakeOcrEngine(['Never called']));
    const pdf = await makeTextAndImagePdf([
      { text: 'First native page', brokenImage: true },
      { text: 'Second native page', brokenImage: true },
    ]);

    const file = await app.addUpload('broken-images.pdf', pdf);

    expect(file).toMatchObject({
      status: 'ready',
      type: 'pdf',
      warnings: ['Some images on pages with text could not be read.'],
    });
    expect(await app.readAll(file.id)).toBe('First native page\n\nSecond native page\n\n');
    expect(engine.calls).toHaveLength(0);
    await expectNoWorkDir(app);
  });
});

describe('OCR shutdown', () => {
  it('aborts OCR during shutdown and leaves no scratch files', async () => {
    const engine = new BlockingOcrEngine();
    const app = await startApp({}, new FakeEmbedder(), undefined, undefined, undefined, engine);
    let closed = false;
    try {
      const upload = await app.upload('slow.docx', await makeDocument());
      expect(upload.status).toBe(202);
      await finishWithin(engine.started, 10_000);

      await finishWithin(app.close(), 5000);
      closed = true;

      expect(engine.aborted).toBe(true);
      expect(engine.calls).toBe(1);
      expect(engine.closed).toBe(1);
      expect(await app.workLeftovers()).toEqual([]);
      expect(await app.ocrInputLeftovers()).toEqual([]);
      await expect(readdir(app.filesDir)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      if (!closed) await app.close();
    }
  }, 15_000);
});
