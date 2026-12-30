import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { DEFAULT_CODE_EXTENSIONS } from './library/file-types.ts';
import { STORE_NAMES } from './stores/index.ts';

/** The UI's dev server. Vite uses the second port when the first one is taken. */
const UI_ORIGINS = ['http://localhost:5173', 'http://localhost:5174'];
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];

export const OCR_LANGUAGES = ['heb', 'eng'] as const;
export type OcrLanguage = (typeof OCR_LANGUAGES)[number];

const ocrDefaults = {
  enabled: true,
  languages: [...OCR_LANGUAGES] as OcrLanguage[],
  maxImageBytes: 20 * 1024 * 1024,
  maxImagePixels: 25_000_000,
  maxImagesPerDocument: 100,
  imageTimeoutMs: 30_000,
  minImageSide: 48,
  pdfRenderScale: 3,
};

const ocrSchema = z.strictObject({
  enabled: z.boolean().default(ocrDefaults.enabled),
  languages: z
    .array(z.enum(OCR_LANGUAGES))
    .min(1)
    .max(OCR_LANGUAGES.length)
    .refine((value) => new Set(value).size === value.length, 'must not repeat a language')
    .default(ocrDefaults.languages),
  maxImageBytes: z
    .int()
    .min(1024 * 1024)
    .max(50 * 1024 * 1024)
    .default(ocrDefaults.maxImageBytes),
  maxImagePixels: z.int().min(100_000).max(100_000_000).default(ocrDefaults.maxImagePixels),
  maxImagesPerDocument: z.int().min(1).max(1000).default(ocrDefaults.maxImagesPerDocument),
  imageTimeoutMs: z.int().min(1000).max(300_000).default(ocrDefaults.imageTimeoutMs),
  minImageSide: z.int().min(1).max(512).default(ocrDefaults.minImageSide),
  pdfRenderScale: z.number().min(1).max(5).default(ocrDefaults.pdfRenderScale),
});

const configSchema = z.strictObject({
  allowedFolders: z.array(z.string().min(1)).default([]),
  maxFileSizeMb: z.number().positive().max(500).default(50),
  codeExtensions: z.array(z.string().regex(/^\.[a-z0-9]+$/)).default(DEFAULT_CODE_EXTENSIONS),
  port: z.int().min(0).max(65_535).default(3717),
  allowedOrigins: z.array(z.url().transform((url) => new URL(url).origin)).default(UI_ORIGINS),
  ollamaUrl: z
    .url()
    .refine((url) => URL.canParse(url) && LOCAL_HOSTS.includes(new URL(url).hostname), {
      message: 'must be on this computer (127.0.0.1 or localhost), because file text is sent to it',
    })
    .default('http://127.0.0.1:11434'),
  embeddingModel: z.string().min(1).default('bge-m3'),
  store: z.enum(STORE_NAMES).default('memory'),
  ocr: ocrSchema.default(ocrDefaults),
});

export type Config = z.output<typeof configSchema>;

/** A problem in the setup that the person starting the server must fix. */
export class ConfigError extends Error {}

export function parseConfig(value: unknown): Config {
  const result = configSchema.safeParse(value);
  if (result.success) return result.data;
  throw new ConfigError(`The config is not valid:\n${z.prettifyError(result.error)}`);
}

/** Reads the file named in LIBRARY_CONFIG, or library.config.json in the current folder. */
export function loadConfig(): Config {
  const chosen = process.env.LIBRARY_CONFIG;
  const path = resolve(chosen ?? 'library.config.json');
  if (!existsSync(path)) {
    if (chosen) throw new ConfigError(`LIBRARY_CONFIG points to a file that does not exist: ${path}`);
    return parseConfig({});
  }
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new ConfigError(`${path} is not valid JSON: ${(error as Error).message}`);
  }
  return parseConfig(value);
}

export function loadToken(): string {
  const token = process.env.LIBRARY_API_TOKEN?.trim() ?? '';
  if (token.length >= 16) return token;
  throw new ConfigError(
    'Set the environment variable LIBRARY_API_TOKEN to a secret of at least 16 characters, then start the server again.',
  );
}
