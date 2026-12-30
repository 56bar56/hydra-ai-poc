import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OcrLanguage } from '../src/config.ts';
import { normalizeOcrText, OcrService, type OcrServiceConfig } from '../src/ocr/service.ts';
import type { OcrEngine, OcrEngineResult } from '../src/ocr/types.ts';

const baseConfig: OcrServiceConfig = {
  enabled: true,
  languages: ['heb', 'eng'],
  maxImageBytes: 20 * 1024 * 1024,
  maxImagePixels: 25_000_000,
  maxImagesPerDocument: 100,
  imageTimeoutMs: 5000,
  minImageSide: 48,
  pdfRenderScale: 3,
};

function fakeEngine(
  recognize: (
    png: Buffer,
    languages: readonly OcrLanguage[],
    signal: AbortSignal,
  ) => Promise<OcrEngineResult>,
): OcrEngine & { closed: number } {
  return {
    closed: 0,
    recognize,
    async close() {
      this.closed += 1;
    },
  };
}

async function png(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background: '#ffffff' } })
    .png()
    .toBuffer();
}

describe('OcrService', () => {
  let image: Buffer;
  let tinyImage: Buffer;
  let tempDir: string;

  beforeAll(async () => {
    image = await png(80, 80);
    tinyImage = await png(10, 10);
    tempDir = await mkdtemp(join(tmpdir(), 'ocr-service-'));
  });

  afterAll(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(tempDir, { recursive: true, force: true });
  });

  it('runs concurrent calls one at a time in call order', async () => {
    let active = 0;
    let maxActive = 0;
    const order: string[] = [];
    const engine = fakeEngine(async (_png, languages) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      order.push(languages.join('+'));
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return { text: 'hello', confidence: 90 };
    });
    const service = new OcrService(baseConfig, engine);
    await Promise.all([
      service.recognizeEncoded(image, { languages: ['eng'] }),
      service.recognizeEncoded(image, { languages: ['heb'] }),
    ]);
    expect(order).toEqual(['eng', 'heb']);
    expect(maxActive).toBe(1);
    await service.close();
  });

  it('rejects promptly on abort and allows the next call to run', async () => {
    let calls = 0;
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const engine = fakeEngine((_png, _languages, signal) => {
      calls += 1;
      if (calls === 1) {
        signalStarted();
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }
      return Promise.resolve({ text: 'second', confidence: 80 });
    });
    const service = new OcrService(baseConfig, engine);
    const controller = new AbortController();
    const first = service.recognizeEncoded(image, { signal: controller.signal });
    await started;
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const second = await service.recognizeEncoded(image);
    expect(second.text).toBe('second');
    expect(second.status).toBe('recognized');
    await service.close();
  });

  it('fails with OCR_FAILED on timeout, aborts the worker call and allows the next call', async () => {
    let calls = 0;
    let aborted = false;
    let enteredFirst!: () => void;
    const started = new Promise<void>((resolve) => {
      enteredFirst = resolve;
    });
    const engine = fakeEngine((_png, _languages, signal) => {
      calls += 1;
      if (calls === 1) {
        enteredFirst();
        return new Promise((_resolve, reject) => {
          if (signal.aborted) {
            aborted = true;
            reject(new Error('aborted'));
            return;
          }
          signal.addEventListener(
            'abort',
            () => {
              aborted = true;
              reject(new Error('aborted'));
            },
            { once: true },
          );
        });
      }
      return Promise.resolve({ text: 'next works', confidence: 88 });
    });
    const service = new OcrService({ ...baseConfig, imageTimeoutMs: 1000 }, engine);
    const first = service.recognizeEncoded(image);
    await started;
    await expect(first).rejects.toMatchObject({ code: 'OCR_FAILED' });
    expect(aborted).toBe(true);
    const second = await service.recognizeEncoded(image);
    expect(second).toMatchObject({ text: 'next works', confidence: 88, status: 'recognized' });
    await service.close();
  });

  it('rejects when OCR is disabled', async () => {
    const engine = fakeEngine(async () => ({ text: 'x', confidence: 1 }));
    const service = new OcrService({ ...baseConfig, enabled: false }, engine);
    await expect(service.recognizeEncoded(image)).rejects.toMatchObject({ code: 'OCR_UNAVAILABLE' });
    await service.close();
  });

  it('passes requested enabled languages to the engine', async () => {
    let received: readonly OcrLanguage[] = [];
    const engine = fakeEngine(async (_png, languages) => {
      received = languages;
      return { text: 'שלום', confidence: 95 };
    });
    const service = new OcrService(baseConfig, engine);
    const result = await service.recognizeEncoded(image, { languages: ['heb'] });
    expect(received).toEqual(['heb']);
    expect(result.languages).toEqual(['heb']);
    await service.close();
  });

  it('rejects languages that are not configured', async () => {
    const engine = fakeEngine(async () => ({ text: 'x', confidence: 1 }));
    const service = new OcrService({ ...baseConfig, languages: ['heb'] }, engine);
    await expect(service.recognizeEncoded(image, { languages: ['eng'] })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    await service.close();
  });

  it('normalizes line endings and whitespace while preserving Hebrew and niqqud', () => {
    expect(normalizeOcrText('\r\n line \r\n\r\n\r\nnext ')).toBe('line\n\nnext');
    expect(normalizeOcrText('שָׁלוֹם עוֹלָם')).toBe('שָׁלוֹם עוֹלָם');
  });

  it('returns empty status for blank engine text', async () => {
    const engine = fakeEngine(async () => ({ text: ' \r\n\t ', confidence: 10 }));
    const service = new OcrService(baseConfig, engine);
    const result = await service.recognizeEncoded(image);
    expect(result.status).toBe('empty');
    expect(result.text).toBe('');
    await service.close();
  });

  it('skips small embedded images but accepts them for direct recognition', async () => {
    const engine = fakeEngine(async () => ({ text: 'direct', confidence: 77 }));
    const service = new OcrService(baseConfig, engine);
    const file = join(tempDir, 'tiny.png');
    await writeFile(file, tinyImage);
    const embedded = await service.recognizeFile(file, undefined);
    expect(embedded.status).toBe('skipped');
    const direct = await service.recognizeEncoded(tinyImage, { enforceMinSide: false });
    expect(direct.status).toBe('recognized');
    await service.close();
  });

  it('closes the engine only once', async () => {
    const engine = fakeEngine(async () => ({ text: 'x', confidence: 1 }));
    const service = new OcrService(baseConfig, engine);
    await service.close();
    await service.close();
    expect(engine.closed).toBe(1);
  });
});
