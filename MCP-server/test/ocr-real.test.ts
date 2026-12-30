import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { normalizeOcrText } from '../src/ocr/service.ts';
import { TesseractEngine } from '../src/ocr/tesseract-engine.ts';
import { renderPdfPageToPng } from './helpers/images.ts';
import { makePdf } from './helpers/pdf.ts';

describe('TesseractEngine with real local models', () => {
  const engine = new TesseractEngine();

  afterAll(async () => {
    await engine.close();
  });

  it('reads large generated English text', async () => {
    const pdf = makePdf(['Invoice reference 2041 total 12500']);
    const png = await renderPdfPageToPng(pdf);
    const result = await engine.recognize(png, ['eng'], new AbortController().signal);
    const text = normalizeOcrText(result.text).toLowerCase();
    expect(text).toContain('invoice');
    expect(text).toContain('2041');
    expect(text).toContain('12500');
  }, 60_000);

  it('reads Hebrew and English with heb+eng', async () => {
    const pdf = readFileSync(join(import.meta.dirname, 'fixtures', 'hebrew-word.pdf'));
    const png = await renderPdfPageToPng(pdf);
    const result = await engine.recognize(png, ['heb', 'eng'], new AbortController().signal);
    const text = normalizeOcrText(result.text);
    expect(text).toMatch(/[\u0590-\u05FF]{2,}/);
    expect(text).toContain('2041');
    expect(text).toMatch(/dana|hydra|english/i);
  }, 60_000);
});
