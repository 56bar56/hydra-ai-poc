import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../src/config.ts';

describe('parseConfig', () => {
  it('uses OCR defaults when the section is omitted', () => {
    expect(parseConfig({}).ocr).toMatchObject({
      enabled: true,
      languages: ['heb', 'eng'],
      maxImageBytes: 20 * 1024 * 1024,
      maxImagePixels: 25_000_000,
      maxImagesPerDocument: 100,
      imageTimeoutMs: 30_000,
      minImageSide: 48,
      pdfRenderScale: 3,
    });
  });

  it('fills OCR defaults for partial overrides', () => {
    const config = parseConfig({ ocr: { enabled: false } });
    expect(config.ocr.enabled).toBe(false);
    expect(config.ocr.languages).toEqual(['heb', 'eng']);
  });

  it('rejects an empty languages list', () => {
    expect(() => parseConfig({ ocr: { languages: [] } })).toThrow(ConfigError);
    expect(() => parseConfig({ ocr: { languages: [] } })).toThrow(/config/i);
  });

  it('rejects duplicate languages', () => {
    expect(() => parseConfig({ ocr: { languages: ['heb', 'heb'] } })).toThrow(/repeat/i);
  });

  it('rejects unknown OCR keys', () => {
    expect(() => parseConfig({ ocr: { unknown: true } })).toThrow(ConfigError);
    expect(() => parseConfig({ ocr: { unknown: true } })).toThrow(/config/i);
  });

  it('rejects out-of-range OCR values', () => {
    expect(() => parseConfig({ ocr: { pdfRenderScale: 6 } })).toThrow(ConfigError);
    expect(() => parseConfig({ ocr: { maxImagesPerDocument: 0 } })).toThrow(ConfigError);
  });
});
