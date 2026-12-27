import { parentPort, workerData } from 'node:worker_threads';
import { LibraryError } from '../errors.ts';
import type { FileType } from '../types.ts';
import { damaged, type Extraction, type WorkerResult } from './index.ts';

const { path, type } = workerData as { path: string; type: FileType };

async function extract(): Promise<Extraction> {
  // Load only the reader that is needed.
  switch (type) {
    case 'pdf':
      return (await import('./pdf.ts')).extractPdf(path);
    case 'docx':
      return (await import('./docx.ts')).extractDocx(path);
    case 'xlsx':
      return (await import('./xlsx.ts')).extractXlsx(path);
    case 'pptx':
      return (await import('./pptx.ts')).extractPptx(path);
    default:
      throw new Error(`No reader for ${type}`);
  }
}

let result: WorkerResult;
try {
  result = { extraction: await extract() };
} catch (cause) {
  const error = cause instanceof LibraryError ? cause : damaged(type, cause);
  const detail = error.cause instanceof Error ? (error.cause.stack ?? '') : String(error.cause ?? '');
  result = { error: { code: error.code, message: error.message, detail } };
}
parentPort!.postMessage(result);
