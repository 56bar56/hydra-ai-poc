import { readdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.ts';
import { LibraryError } from '../src/library/errors.ts';
import { OcrService } from '../src/ocr/service.ts';
import { TesseractEngine } from '../src/ocr/tesseract-engine.ts';
import { FakeEmbedder, startApp, type FileView, type TestApp } from './helpers/app.ts';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const DOCUMENT_EXTENSIONS = new Set(['.pdf', '.docx', '.xlsx', '.pptx']);
// Indexing allows five minutes for OCR, plus time for chunking and embedding.
const INDEX_TIMEOUT_MS = 6 * 60_000;
const TEST_TIMEOUT_MS = 30 * 60_000;
const FAILURE_WARNING_PREFIXES = [
  'OCR could not read ',
  'OCR is unavailable, ',
  'Some PDF pages could not be rendered for OCR.',
  'Some images on pages with text could not be read.',
];

const sampleDir = process.env.OCR_SAMPLE_DIR;
const maybe = sampleDir ? describe : describe.skip;

maybe('real OCR samples', () => {
  it(
    'reads available images and documents without errors',
    async () => {
      if (!sampleDir) throw new Error('OCR_SAMPLE_DIR is not set.');
      const entries = await readdir(sampleDir, { withFileTypes: true });
      const files = entries
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));
      const images = files.filter((name) => IMAGE_EXTENSIONS.has(extname(name).toLowerCase()));
      const documents = files.filter((name) => DOCUMENT_EXTENSIONS.has(extname(name).toLowerCase()));
      const ignored = files.length - images.length - documents.length;

      console.log(
        `OCR samples from ${sampleDir}: ${images.length} image(s), ${documents.length} document(s)` +
          (ignored > 0 ? `, ignoring ${ignored} unsupported file(s)` : ''),
      );
      if (images.length + documents.length === 0) {
        throw new Error(`No supported image or document samples found in ${sampleDir}.`);
      }

      const failures: string[] = [];
      const cleanupFailures: string[] = [];

      if (images.length > 0) {
        const ocr = new OcrService(parseConfig({}).ocr, new TesseractEngine());
        try {
          for (const name of images) await checkImage(ocr, name, sampleDir, failures);
        } finally {
          await ocr.close();
        }
      }

      if (documents.length > 0) {
        const app = await startApp(
          {},
          new FakeEmbedder(),
          undefined,
          undefined,
          undefined,
          new TesseractEngine(),
        );
        try {
          for (const name of documents) await checkDocument(app, name, sampleDir, failures);
        } finally {
          const filesDir = app.filesDir;
          try {
            const [incoming, work, ocrInput] = await Promise.all([
              app.leftovers(),
              app.workLeftovers(),
              app.ocrInputLeftovers(),
            ]);
            if (incoming.length > 0) cleanupFailures.push(`incoming leftovers: ${incoming.join(', ')}`);
            if (work.length > 0) cleanupFailures.push(`work leftovers: ${work.join(', ')}`);
            if (ocrInput.length > 0) cleanupFailures.push(`ocr-input leftovers: ${ocrInput.join(', ')}`);
          } catch (error) {
            cleanupFailures.push(`could not check temporary files: ${describeError(error)}`);
          }

          try {
            await app.close();
          } catch (error) {
            cleanupFailures.push(`could not close the test app: ${describeError(error)}`);
          }

          try {
            const left = await readdir(filesDir);
            cleanupFailures.push(`run folder still exists: ${filesDir} (${left.join(', ')})`);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
              cleanupFailures.push(`could not check the run folder ${filesDir}: ${describeError(error)}`);
            }
          }
        }
      }

      expect(failures).toEqual([]);
      expect(cleanupFailures).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});

async function checkImage(ocr: OcrService, name: string, folder: string, failures: string[]): Promise<void> {
  console.log(`\n[image] ${name}`);
  const started = performance.now();
  try {
    const data = await readFile(join(folder, name));
    const result = await ocr.recognizeEncoded(data);
    console.log(`  status: ${result.status}`);
    console.log(`  confidence: ${result.confidence.toFixed(1)}`);
    console.log(`  languages: ${result.languages.join('+')}`);
    console.log(`  elapsed: ${Math.round(performance.now() - started)} ms`);
    printText(result.text);
  } catch (error) {
    console.log(`  elapsed: ${Math.round(performance.now() - started)} ms`);
    console.log(`  error: ${describeError(error)}`);
    failures.push(`${name}: ${describeError(error)}`);
  }
}

async function checkDocument(app: TestApp, name: string, folder: string, failures: string[]): Promise<void> {
  console.log(`\n[document] ${name}`);
  const started = performance.now();
  try {
    const data = await readFile(join(folder, name));
    const upload = await app.upload(name, data);
    if (upload.status !== 202 && upload.status !== 200) {
      throw new Error(`Upload returned ${upload.status}: ${JSON.stringify(upload.body)}`);
    }
    const id = upload.body?.file?.id;
    if (typeof id !== 'string') {
      throw new Error(`Upload response has no file id: ${JSON.stringify(upload.body)}`);
    }

    const file = await waitForFile(app, id);
    console.log(`  type: ${file.type}`);
    console.log(`  status: ${file.status}`);
    console.log(`  warnings:${file.warnings.length === 0 ? ' (none)' : ''}`);
    for (const warning of file.warnings) console.log(`    - ${warning}`);
    console.log(`  error: ${file.error ? `${file.error.code}: ${file.error.message}` : 'none'}`);
    console.log(`  elapsed: ${Math.round(performance.now() - started)} ms`);

    if (file.status !== 'ready') {
      failures.push(
        `${name}: ${file.status}${file.error ? ` (${file.error.code}: ${file.error.message})` : ''}`,
      );
      return;
    }
    for (const warning of file.warnings) {
      if (FAILURE_WARNING_PREFIXES.some((prefix) => warning.startsWith(prefix))) {
        failures.push(`${name}: ${warning}`);
      }
    }

    printText(await app.readAll(id));
  } catch (error) {
    console.log(`  elapsed: ${Math.round(performance.now() - started)} ms`);
    console.log(`  error: ${describeError(error)}`);
    failures.push(`${name}: ${describeError(error)}`);
  }
}

async function waitForFile(app: TestApp, id: string): Promise<FileView> {
  const deadline = performance.now() + INDEX_TIMEOUT_MS;
  for (;;) {
    const { status, body } = await app.api(`/api/files/${id}`);
    if (status !== 200) throw new Error(`GET /api/files/${id} returned ${status}: ${JSON.stringify(body)}`);
    const file = body as FileView;
    if (file.status !== 'processing') return file;
    if (performance.now() >= deadline) {
      throw new Error(`Indexing did not finish within ${INDEX_TIMEOUT_MS / 60_000} minutes.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function printText(text: string): void {
  if (text.trim() === '') {
    console.log('  text: (empty)');
    return;
  }
  console.log('  text:');
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) console.log(`    ${line}`);
}

function describeError(error: unknown): string {
  if (error instanceof LibraryError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}
