import { Controller, Delete, Get, HttpStatus, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiDefaultResponse,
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
import {
  presentAdded,
  presentDeleted,
  presentFile,
  presentHits,
  presentList,
  presentPage,
} from '../present.ts';
import { AddedDto, ContentDto, DeletedDto, ErrorDto, FileDto, FileListDto, SearchDto } from './dto.ts';
import { UploadReceiver } from './upload.ts';

const page = z.coerce.number().int().min(1).default(1);
const listQuery = z.object({ page, page_size: z.coerce.number().int().min(1).max(200).default(50) });
const contentQuery = z.object({ page });
const searchQuery = z.object({
  q: z.string('Write what to search for').min(1).max(2000),
  limit: z.coerce.number().int().min(1).max(MAX_SEARCH_RESULTS).default(8),
});

@ApiTags('files')
@ApiBearerAuth()
@ApiDefaultResponse({ type: ErrorDto, description: 'Any error' })
@Controller('api')
export class FilesController {
  readonly #library: Library;
  readonly #uploads: UploadReceiver;

  constructor(@Inject(Library) library: Library, @Inject(UploadReceiver) uploads: UploadReceiver) {
    this.#library = library;
    this.#uploads = uploads;
  }

  @Post('files')
  @ApiOperation({ summary: 'Upload one file. Then call GET /api/files/{id} until it is ready or failed.' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiResponse({ status: 202, type: AddedDto, description: 'Accepted. Indexing has started.' })
  @ApiResponse({ status: 200, type: AddedDto, description: 'The library already has this file.' })
  async upload(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { path, name } = await this.#uploads.receive(request, response);
    const added = await this.#library.addUpload(path, name);
    response.status(added.outcome === 'already_exists' ? HttpStatus.OK : HttpStatus.ACCEPTED);
    return presentAdded(added);
  }

  @Get('files')
  @ApiOperation({ summary: 'List files, newest first' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'page_size', required: false, type: Number, description: '1 to 200, default 50' })
  @ApiOkResponse({ type: FileListDto })
  async list(@Query() query: unknown) {
    const { page, page_size } = parse(listQuery, query);
    return presentList(await this.#library.listFiles(page, page_size), page, page_size);
  }

  @Get('files/:id')
  @ApiOperation({ summary: 'File details and indexing progress' })
  @ApiOkResponse({ type: FileDto })
  async get(@Param('id') id: string) {
    return presentFile(await this.#library.getFile(id));
  }

  @Get('files/:id/content')
  @ApiOperation({ summary: 'Read the text of a file, in pages of about 10,000 characters' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiOkResponse({ type: ContentDto })
  async read(@Param('id') id: string, @Query() query: unknown) {
    return presentPage(await this.#library.readFile(id, parse(contentQuery, query).page));
  }

  @Delete('files/:id')
  @ApiOperation({ summary: 'Delete a file from the library. The original on disk is not touched.' })
  @ApiOkResponse({ type: DeletedDto })
  async delete(@Param('id') id: string) {
    return presentDeleted(await this.#library.deleteFile(id));
  }

  @Get('search')
  @ApiOperation({ summary: 'Search by meaning and by words' })
  @ApiQuery({ name: 'q', type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: '1 to 20, default 8' })
  @ApiOkResponse({ type: SearchDto })
  async search(@Query() query: unknown) {
    const { q, limit } = parse(searchQuery, query);
    return presentHits(await this.#library.search(q, limit));
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new LibraryError('INVALID_INPUT', problems.join('. '));
}
