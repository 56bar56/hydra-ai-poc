import { parentPort, workerData } from 'node:worker_threads';
import { LibraryError } from '../errors.ts';
import type { FileType } from '../types.ts';
import { ExtractTools } from './context.ts';
import { damaged, type Extraction, type ExtractOptions, type WorkerResult } from './index.ts';

interface WorkerData {
  path: string;
  type: FileType;
  context: Required<
    Pick<
      ExtractOptions,
      | 'workDir'
      | 'ocrEnabled'
      | 'maxImages'
      | 'maxImageBytes'
      | 'maxImagePixels'
      | 'minImageSide'
      | 'pdfRenderScale'
    >
  >;
}

const { path, type, context } = workerData as WorkerData;
const tools = new ExtractTools(context);

async function extract(): Promise<Extraction> {
  // Load only the reader that is needed.
  switch (type) {
    case 'pdf':
      return (await import('./pdf.ts')).extractPdf(path, tools);
    case 'docx':
      return (await import('./docx.ts')).extractDocx(path, tools);
    case 'xlsx':
      return (await import('./xlsx.ts')).extractXlsx(path, tools);
    case 'pptx':
      return (await import('./pptx.ts')).extractPptx(path, tools);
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
