import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import multer, { MulterError } from 'multer';
import { LibraryError } from '../library/errors.ts';
import { Library } from '../library/library.ts';
import { tooLarge } from '../library/path-guard.ts';

export const MAX_FILE_BYTES = Symbol('MAX_FILE_BYTES');

/** Receives one uploaded file and writes it to disk. multer removes the file if anything goes wrong. */
@Injectable()
export class UploadReceiver {
  readonly #maxBytes: number;
  readonly #receive: ReturnType<multer.Multer['single']>;

  constructor(@Inject(Library) library: Library, @Inject(MAX_FILE_BYTES) maxBytes: number) {
    this.#maxBytes = maxBytes;
    this.#receive = multer({
      storage: multer.diskStorage({
        destination: (_request, _file, done) => done(null, library.incomingDir),
        filename: (_request, _file, done) => done(null, randomUUID()),
      }),
      limits: { fileSize: maxBytes, files: 1, fields: 10, fieldSize: 10_000 },
      defParamCharset: 'utf8', // the default garbles Hebrew file names
      fileFilter: (_request, file, done) => {
        try {
          library.checkType(file.originalname);
          done(null, true);
        } catch (error) {
          done(error as Error);
        }
      },
    }).single('file');
  }

  async receive(request: Request, response: Response): Promise<{ path: string; name: string }> {
    await new Promise<void>((resolve, reject) => {
      this.#receive(request, response, (error: unknown) =>
        error ? reject(this.#explain(error)) : resolve(),
      );
    });
    if (!request.file) {
      throw new LibraryError(
        'INVALID_INPUT',
        'Send the file as multipart/form-data in a field named "file".',
      );
    }
    return { path: request.file.path, name: request.file.originalname };
  }

  #explain(error: unknown): unknown {
    if (error instanceof LibraryError) return error;
    if (error instanceof MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') return tooLarge(this.#maxBytes);
      return new LibraryError(
        'INVALID_INPUT',
        `Send exactly one file in a field named "file". ${error.message}.`,
      );
    }
    const isBadRequest = error instanceof Error && !('code' in error);
    return isBadRequest
      ? new LibraryError('INVALID_INPUT', `The upload could not be read: ${error.message}.`)
      : error;
  }
}
