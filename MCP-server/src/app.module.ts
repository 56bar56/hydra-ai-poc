import { rm } from 'node:fs/promises';
import { Inject, Logger, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import { CollectionsController } from './api/collections.controller.ts';
import { DocumentsController } from './api/documents.controller.ts';
import { FeedbackController } from './api/feedback.controller.ts';
import { FilesController } from './api/files.controller.ts';
import { ACCESS, MeController } from './api/me.controller.ts';
import { MAX_FILE_BYTES, UploadReceiver } from './api/upload.ts';
import type { Config } from './config.ts';
import { FEEDBACK_STORE, MemoryFeedbackStore } from './feedback/feedback.ts';
import { OllamaEmbedder, type Embedder } from './library/embedder.ts';
import { Library } from './library/library.ts';
import type { Access } from './login.ts';
import { createRunFolder } from './run-folder.ts';
import { STORES } from './stores/index.ts';

const FILES_FOLDER = Symbol('FILES_FOLDER');

interface FilesFolder {
  path: string;
  /** Whether it goes away with this run, as everything in the in-memory store does. */
  isTemporary: boolean;
}

export interface AppOptions {
  config: Config;
  /** Needed when `config.store` is a database. */
  databaseUrl?: string;
  /** How people are recognised. Not used over stdio, where only the person who started it can call. */
  access?: Access;
  /** Tests replace the embedding model. */
  embedder?: Embedder;
}

@Module({})
export class AppModule implements OnApplicationShutdown {
  readonly #library: Library;
  readonly #filesFolder: FilesFolder;

  constructor(@Inject(Library) library: Library, @Inject(FILES_FOLDER) filesFolder: FilesFolder) {
    this.#library = library;
    this.#filesFolder = filesFolder;
  }

  static register({ config, databaseUrl, access, embedder }: AppOptions): DynamicModule {
    const maxFileBytes = Math.floor(config.maxFileSizeMb * 1024 * 1024);
    return {
      module: AppModule,
      controllers: [
        CollectionsController,
        DocumentsController,
        FeedbackController,
        FilesController,
        MeController,
      ],
      providers: [
        UploadReceiver,
        { provide: ACCESS, useValue: access ?? null },
        { provide: FEEDBACK_STORE, useFactory: () => new MemoryFeedbackStore() },
        { provide: MAX_FILE_BYTES, useValue: maxFileBytes },
        {
          provide: FILES_FOLDER,
          useFactory: async (): Promise<FilesFolder> =>
            config.store === 'memory'
              ? { path: await createRunFolder(), isTemporary: true }
              : { path: config.filesFolder, isTemporary: false },
        },
        {
          provide: Library,
          inject: [FILES_FOLDER],
          useFactory: async (filesFolder: FilesFolder) => {
            const logger = new Logger('Library');
            const usedEmbedder = embedder ?? new OllamaEmbedder(config.ollamaUrl, config.embeddingModel);
            const library = new Library({
              store: await STORES[config.store]({
                databaseUrl,
                embeddingModel: usedEmbedder.model,
                onNotice: (message) => logger.warn(message),
              }),
              embedder: usedEmbedder,
              filesDir: filesFolder.path,
              allowedFolders: config.allowedFolders,
              codeExtensions: config.codeExtensions,
              maxFileBytes,
              logError: (message, error) => logger.error(message, describe(error)),
            });
            try {
              await library.open();
            } catch (error) {
              await library.close(); // gives the library back, so another server can use it
              throw error;
            }
            return library;
          },
        },
      ],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#library.close();
    const { path, isTemporary } = this.#filesFolder;
    if (isTemporary) await rm(path, { recursive: true, force: true, maxRetries: 3 });
  }
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause
    ? `\nCaused by: ${error.cause instanceof Error ? error.cause.stack : error.cause}`
    : '';
  return `${error.stack}${cause}`;
}
