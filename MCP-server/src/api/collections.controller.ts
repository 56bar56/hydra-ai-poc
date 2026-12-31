import { Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Req, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiDefaultResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Library } from '../library/library.ts';
import { CollectionDto, ErrorDto } from './dto.ts';
import { jsonBody } from './json-body.ts';
import { toCollection } from './ui-format.ts';

const name = z.string().trim().min(1).max(60);
const description = z.string().trim().max(200);
const createSchema = z.object({ name, description: description.default('') });
const updateSchema = z.object({ name: name.optional(), description: description.optional() });
const membershipSchema = z.object({ collectionIds: z.array(z.string()).max(1000) });

const text = { type: 'string' };
const detailsBody = { schema: { type: 'object', properties: { name: text, description: text } } };
const idsBody = { schema: { type: 'object', properties: { collectionIds: { type: 'array', items: text } } } };

/** Collections of documents, for the UI in barbot/. */
@ApiTags('collections (UI)')
@ApiBearerAuth()
@ApiDefaultResponse({ type: ErrorDto, description: 'Any error' })
@Controller('api')
export class CollectionsController {
  readonly #library: Library;

  constructor(@Inject(Library) library: Library) {
    this.#library = library;
  }

  @Get('collections')
  @ApiOperation({ summary: 'All collections, oldest first' })
  @ApiOkResponse({ type: [CollectionDto] })
  async list() {
    return (await this.#library.listCollections()).map(toCollection);
  }

  @Post('collections')
  @ApiOperation({ summary: 'Create an empty collection' })
  @ApiBody(detailsBody)
  @ApiCreatedResponse({ type: CollectionDto })
  async create(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    return toCollection(
      await this.#library.createCollection(await jsonBody(createSchema, request, response)),
    );
  }

  @Patch('collections/:id')
  @ApiOperation({ summary: 'Change the name or description' })
  @ApiBody(detailsBody)
  @ApiOkResponse({ type: CollectionDto })
  async update(
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const changes = await jsonBody(updateSchema, request, response);
    return toCollection(await this.#library.updateCollection(id, changes));
  }

  @Delete('collections/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a collection. Its documents stay.' })
  @ApiNoContentResponse()
  async delete(@Param('id') id: string): Promise<void> {
    await this.#library.deleteCollection(id);
  }

  @Put('documents/:id/collections')
  @HttpCode(204)
  @ApiOperation({ summary: 'Put a document in exactly these collections' })
  @ApiBody(idsBody)
  @ApiNoContentResponse()
  async assign(
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const { collectionIds } = await jsonBody(membershipSchema, request, response);
    await this.#library.setFileCollections(id, collectionIds);
  }
}
