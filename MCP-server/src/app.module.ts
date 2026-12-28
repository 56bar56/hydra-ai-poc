import { rm } from 'node:fs/promises';
import { Inject, Logger, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import { CollectionsController } from './api/collections.controller.ts';
import { DocumentsController } from './api/documents.controller.ts';
import { FeedbackController } from './api/feedback.controller.ts';
import { FilesController } from './api/files.controller.ts';
import { MAX_FILE_BYTES, UploadReceiver } from './api/upload.ts';
import type { Config } from './config.ts';
import { FEEDBACK_STORE, MemoryFeedbackStore } from './feedback/feedback.ts';
import { OllamaEmbedder, type Embedder } from './library/embedder.ts';
import { Library } from './library/library.ts';
import { createRunFolder } from './run-folder.ts';
import { STORES } from './stores/index.ts';

const FILES_DIR = Symbol('FILES_DIR');

export interface AppOptions {
  config: Config;
  /** Needed when `config.store` is a database. */
  databaseUrl?: string;
  /** Tests replace the embedding model. */
  embedder?: Embedder;
}

@Module({})
export class AppModule implements OnApplicationShutdown {
  readonly #library: Library;
  readonly #filesDir: string;

  constructor(@Inject(Library) library: Library, @Inject(FILES_DIR) filesDir: string) {
    this.#library = library;
    this.#filesDir = filesDir;
  }

  static register({ config, databaseUrl, embedder }: AppOptions): DynamicModule {
    const maxFileBytes = Math.floor(config.maxFileSizeMb * 1024 * 1024);
    return {
      module: AppModule,
      controllers: [CollectionsController, DocumentsController, FeedbackController, FilesController],
      providers: [
        UploadReceiver,
        { provide: FEEDBACK_STORE, useFactory: () => new MemoryFeedbackStore() },
        { provide: MAX_FILE_BYTES, useValue: maxFileBytes },
        { provide: FILES_DIR, useFactory: () => createRunFolder() },
        {
          provide: Library,
          inject: [FILES_DIR],
          useFactory: async (filesDir: string) => {
            const logger = new Logger('Library');
            const usedEmbedder = embedder ?? new OllamaEmbedder(config.ollamaUrl, config.embeddingModel);
            const library = new Library({
              store: await STORES[config.store]({
                databaseUrl,
                embeddingModel: usedEmbedder.model,
                onNotice: (message) => logger.warn(message),
              }),
              embedder: usedEmbedder,
              filesDir,
              allowedFolders: config.allowedFolders,
              codeExtensions: config.codeExtensions,
              maxFileBytes,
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
    // Copies do not outlive a run yet, also when the store does.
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
