import { rm } from 'node:fs/promises';
import { Inject, Logger, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import { DocumentsController } from './api/documents.controller.ts';
import { FilesController } from './api/files.controller.ts';
import { MAX_FILE_BYTES, UploadReceiver } from './api/upload.ts';
import type { Config } from './config.ts';
import { OllamaEmbedder, type Embedder } from './library/embedder.ts';
import { Library } from './library/library.ts';
import { OcrService } from './ocr/service.ts';
import { TesseractEngine } from './ocr/tesseract-engine.ts';
import type { OcrEngine } from './ocr/types.ts';
import { createRunFolder } from './run-folder.ts';
import { STORES } from './stores/index.ts';

const FILES_DIR = Symbol('FILES_DIR');

export interface AppOptions {
  config: Config;
  /** Tests replace the embedding model. */
  embedder?: Embedder;
  /** Tests replace the OCR engine so they never load real models. */
  ocrEngine?: OcrEngine;
}

@Module({})
export class AppModule implements OnApplicationShutdown {
  readonly #library: Library;
  readonly #ocr: OcrService;
  readonly #filesDir: string;

  constructor(
    @Inject(Library) library: Library,
    @Inject(FILES_DIR) filesDir: string,
    @Inject(OcrService) ocr: OcrService,
  ) {
    this.#library = library;
    this.#filesDir = filesDir;
    this.#ocr = ocr;
  }

  static register({ config, embedder, ocrEngine }: AppOptions): DynamicModule {
    const maxFileBytes = Math.floor(config.maxFileSizeMb * 1024 * 1024);
    return {
      module: AppModule,
      controllers: [DocumentsController, FilesController],
      providers: [
        UploadReceiver,
        { provide: MAX_FILE_BYTES, useValue: maxFileBytes },
        { provide: FILES_DIR, useFactory: () => createRunFolder() },
        {
          provide: OcrService,
          useFactory: () => new OcrService(config.ocr, ocrEngine ?? new TesseractEngine()),
        },
        {
          provide: Library,
          inject: [FILES_DIR, OcrService],
          useFactory: async (filesDir: string, ocr: OcrService) => {
            const logger = new Logger('Library');
            const library = new Library({
              store: await STORES[config.store](),
              embedder: embedder ?? new OllamaEmbedder(config.ollamaUrl, config.embeddingModel),
              filesDir,
              allowedFolders: config.allowedFolders,
              codeExtensions: config.codeExtensions,
              maxFileBytes,
              ocr,
              logError: (message, error) => logger.error(message, describe(error)),
            });
            await library.open();
            return library;
          },
        },
      ],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#library.close();
    await this.#ocr.close();
    // The library is empty after a restart, so this run's copies are of no more use.
    await rm(this.#filesDir, { recursive: true, force: true, maxRetries: 3 });
  }
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause
    ? `\nCaused by: ${error.cause instanceof Error ? error.cause.stack : error.cause}`
    : '';
  return `${error.stack}${cause}`;
}
