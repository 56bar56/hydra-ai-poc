import { createReadStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiDefaultResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { LibraryError } from '../library/errors.ts';
import { Library, MAX_SEARCH_RESULTS } from '../library/library.ts';
import type { FileRecord } from '../library/types.ts';
import { DocumentDto, ErrorDto, PassageDto, SearchHitDto, StorageDto, UploadResultDto } from './dto.ts';
import { parse } from './files.controller.ts';
import { toDocument, toPassages, toSearchHit, UPLOAD_TYPES } from './ui-format.ts';
import { UploadReceiver, type Rejected } from './upload.ts';

const LIST_BATCH = 200;
const searchQuery = z.object({
  q: z.string('Write what to search for').max(2000),
  limit: z.coerce.number().int().min(1).max(MAX_SEARCH_RESULTS).default(8),
});

/** The API of the UI in barbot/. Its contract is in barbot/README.md. */
@ApiTags('documents (UI)')
@ApiBearerAuth()
@ApiDefaultResponse({ type: ErrorDto, description: 'Any error' })
@Controller('api')
export class DocumentsController {
  readonly #library: Library;
  readonly #uploads: UploadReceiver;

  constructor(@Inject(Library) library: Library, @Inject(UploadReceiver) uploads: UploadReceiver) {
    this.#library = library;
    this.#uploads = uploads;
  }

  @Get('documents')
  @ApiOperation({ summary: 'All documents, newest first' })
  @ApiOkResponse({ type: [DocumentDto] })
  async list() {
    const files: FileRecord[] = [];
    for (let page = 1; ; page++) {
      const batch = await this.#library.listFiles(page, LIST_BATCH);
      files.push(...batch.files);
      if (batch.files.length < LIST_BATCH) return files.map(toDocument);
    }
  }

  @Post('documents')
  @HttpCode(202)
  @ApiOperation({ summary: 'Upload files. Some can be accepted while others are rejected.' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['files'],
      properties: { files: { type: 'array', items: { type: 'string', format: 'binary' } } },
    },
  })
  @ApiResponse({ status: 202, type: UploadResultDto })
  async upload(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { files, rejected, discard } = await this.#uploads.receiveMany(request, response);
    const accepted = new Map<string, FileRecord>();
    try {
      for (const { path, name } of files) {
        try {
          const { file } = await this.#library.addUpload(path, name);
          accepted.set(file.id, file);
        } catch (error) {
          rejected.push({ name, reason: rejectReason(error) });
        }
      }
    } finally {
      await discard();
    }
    return { accepted: [...accepted.values()].map(toDocument), rejected };
  }

  @Delete('documents/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a document and everything made from it' })
  @ApiNoContentResponse()
  async delete(@Param('id') id: string): Promise<void> {
    await this.#library.deleteFile(id);
  }

  @Post('documents/:id/retry')
  @HttpCode(202)
  @ApiOperation({ summary: 'Process a failed document again' })
  @ApiResponse({ status: 202, type: DocumentDto })
  async retry(@Param('id') id: string) {
    return toDocument(await this.#library.retry(id));
  }

  @Post('documents/:id/replacement')
  @HttpCode(202)
  @ApiOperation({ summary: 'Upload a new version. The old one stays in use until the new one is ready.' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiResponse({ status: 202, type: DocumentDto })
  async replace(
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { path, name } = await this.#uploads.receive(request, response);
    if (!this.#library.isType(name, UPLOAD_TYPES)) {
      await rm(path, { force: true });
      throw new LibraryError('UNSUPPORTED_TYPE', `"${name}" is not a type that can be uploaded here.`);
    }
    return toDocument(await this.#library.replaceUpload(id, path, name));
  }

  @Delete('documents/:id/replacement')
  @HttpCode(204)
  @ApiOperation({ summary: 'Stop a new version, or forget one that failed' })
  @ApiNoContentResponse()
  async cancelReplacement(@Param('id') id: string): Promise<void> {
    await this.#library.cancelReplacement(id);
  }

  @Get('documents/:id/content')
  @ApiOperation({ summary: 'Download the original file' })
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async content(@Param('id') id: string, @Res({ passthrough: true }) response: Response) {
    const { file, path } = await this.#library.getCopy(id);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(createReadStream(path), {
      type: 'application/octet-stream', // never shown in the browser as a page
      disposition: `attachment; filename*=UTF-8''${encodeFileName(file.name)}`,
      length: file.sizeBytes,
    });
  }

  @Get('documents/:id/passages')
  @ApiOperation({ summary: 'The text of a document in order, by page, slide, sheet or heading' })
  @ApiOkResponse({ type: [PassageDto] })
  async passages(@Param('id') id: string) {
    const { file, sections } = await this.#library.readSections(id);
    return toPassages(file, sections);
  }

  @Get('search')
  @ApiOperation({ summary: 'Search by meaning and by words, best first' })
  @ApiQuery({ name: 'q', type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: '1 to 20, default 8' })
  @ApiOkResponse({ type: [SearchHitDto] })
  async search(@Query() query: unknown) {
    const { q, limit } = parse(searchQuery, query);
    if (q.trim() === '') return [];
    return (await this.#library.search(q, limit)).map(toSearchHit);
  }

  @Get('storage')
  @ApiOperation({ summary: 'Used and total space' })
  @ApiOkResponse({ type: StorageDto })
  async storage() {
    const { usedBytes, freeBytes } = await this.#library.getStorage();
    return { usedBytes, totalBytes: usedBytes + freeBytes };
  }
}

function rejectReason(error: unknown): Rejected['reason'] {
  if (error instanceof LibraryError && error.code === 'UNSUPPORTED_TYPE') return 'unsupported_type';
  throw error;
}

/** encodeURIComponent leaves a few characters that are not allowed in this header. */
function encodeFileName(name: string): string {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
