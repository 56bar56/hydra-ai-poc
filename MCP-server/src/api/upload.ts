import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Inject, Injectable } from '@nestjs/common';
import type { Request, RequestHandler, Response } from 'express';
import multer, { MulterError } from 'multer';
import { LibraryError } from '../library/errors.ts';
import { Library } from '../library/library.ts';
import { tooLarge } from '../library/path-guard.ts';
import { UPLOAD_TYPES } from './ui-format.ts';

export const MAX_FILE_BYTES = Symbol('MAX_FILE_BYTES');
const MAX_FILES = 50;

export interface Rejected {
  name: string;
  reason: 'unsupported_type' | 'too_large';
}

interface Received {
  files: { path: string; name: string }[];
  rejected: Rejected[];
  /** Removes files that were not added to the library. */
  discard: () => Promise<void>;
}

/** Receives uploaded files and writes them to disk. multer removes them if anything goes wrong. */
@Injectable()
export class UploadReceiver {
  readonly #library: Library;
  readonly #maxBytes: number;

  constructor(@Inject(Library) library: Library, @Inject(MAX_FILE_BYTES) maxBytes: number) {
    this.#library = library;
    this.#maxBytes = maxBytes;
  }

  /** Receives one file in the field "file". Anything wrong with it is an error. */
  async receive(request: Request, response: Response): Promise<{ path: string; name: string }> {
    const receive = multer({
      storage: multer.diskStorage({
        destination: (_request, _file, done) => done(null, this.#library.incomingDir),
        filename: (_request, _file, done) => done(null, randomUUID()),
      }),
      limits: { fileSize: this.#maxBytes, files: 1, fields: 10, fieldSize: 10_000 },
      defParamCharset: 'utf8', // the default garbles Hebrew file names
      fileFilter: (_request, file, done) => {
        try {
          this.#library.checkType(file.originalname);
          done(null, true);
        } catch (error) {
          done(error as Error);
        }
      },
    }).single('file');
    await this.#run(receive, request, response);
    if (!request.file) {
      throw new LibraryError(
        'INVALID_INPUT',
        'Send the file as multipart/form-data in a field named "file".',
      );
    }
    return { path: request.file.path, name: request.file.originalname };
  }

  /** Receives files in the field "files". A file that is refused does not stop the others. */
  async receiveMany(request: Request, response: Response): Promise<Received> {
    const received: Received = {
      files: [],
      rejected: [],
      discard: async () => {
        await Promise.all(received.files.map(({ path }) => rm(path, { force: true })));
      },
    };
    const receive = multer({
      storage: {
        _handleFile: (_request, file, done) => {
          this.#save(file, received).then(() => done(null, {}), done);
        },
        _removeFile: (_request, _file, done) => done(null), // see discard
      },
      limits: { files: MAX_FILES, fields: 10, fieldSize: 10_000 },
      defParamCharset: 'utf8',
      fileFilter: (_request, file, done) => {
        const isSupported = this.#library.isType(file.originalname, UPLOAD_TYPES);
        if (!isSupported) received.rejected.push({ name: file.originalname, reason: 'unsupported_type' });
        done(null, isSupported);
      },
    }).array('files');
    try {
      await this.#run(receive, request, response);
      if (received.files.length + received.rejected.length === 0) {
        throw new LibraryError('INVALID_INPUT', 'Send files as multipart/form-data in fields named "files".');
      }
    } catch (error) {
      await received.discard();
      throw error;
    }
    return received;
  }

  async #save(file: Express.Multer.File, { files, rejected }: Received): Promise<void> {
    const path = join(this.#library.incomingDir, randomUUID());
    files.push({ path, name: file.originalname });
    let size = 0;
    const limit = new Transform({
      // Read the rest of a file that is too large, so the files after it still arrive.
      transform: (data: Buffer, _encoding, done) => {
        size += data.length;
        done(null, size > this.#maxBytes ? undefined : data);
      },
    });
    await pipeline(file.stream, limit, createWriteStream(path, { flags: 'wx' }));
    if (size <= this.#maxBytes) return;
    files.splice(
      files.findIndex((item) => item.path === path),
      1,
    );
    rejected.push({ name: file.originalname, reason: 'too_large' });
    await rm(path, { force: true });
  }

  async #run(receive: RequestHandler, request: Request, response: Response): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      receive(request, response, (error: unknown) => (error ? reject(this.#explain(error)) : resolve()));
    });
  }

  #explain(error: unknown): unknown {
    if (error instanceof LibraryError) return error;
    if (error instanceof MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') return tooLarge(this.#maxBytes);
      return new LibraryError(
        'INVALID_INPUT',
        `The upload has too many files or a wrong field name. ${error.message}.`,
      );
    }
    const isBadRequest = error instanceof Error && !('code' in error);
    return isBadRequest
      ? new LibraryError('INVALID_INPUT', `The upload could not be read: ${error.message}.`)
      : error;
  }
}
