import { copyFile, mkdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const outDir = fileURLToPath(new URL('../ocr-data/', import.meta.url));
await mkdir(outDir, { recursive: true });

for (const lang of ['heb', 'eng']) {
  const packageDir = dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
  const source = join(packageDir, '4.0.0_best_int', `${lang}.traineddata.gz`);
  const info = await stat(source);
  if (!info.isFile() || info.size < 100_000) {
    throw new Error(`Missing or invalid traineddata for ${lang}: ${source}`);
  }
  await copyFile(source, join(outDir, `${lang}.traineddata.gz`));
  console.log(`${lang}: ${info.size} bytes`);
}
