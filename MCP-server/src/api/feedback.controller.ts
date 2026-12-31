import { Controller, Delete, Get, HttpCode, Inject, Param, Put, Req, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiDefaultResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { FEEDBACK_STORE, REASONS, SOURCE_KINDS, type FeedbackStore } from '../feedback/feedback.ts';
import { LibraryError } from '../library/errors.ts';
import { ErrorDto, FeedbackDto, SavedFeedbackDto } from './dto.ts';
import { parse } from './files.controller.ts';
import { jsonBody } from './json-body.ts';

const idSchema = z.object({ id: z.uuid() });
const feedbackSchema = z
  .object({
    rating: z.enum(['up', 'down']),
    reason: z.enum(REASONS).nullable().default(null),
    comment: z.string().trim().max(1000).default(''),
    question: z.string().min(1).max(100_000),
    answer: z.string().max(200_000),
    sources: z
      .array(
        z.object({
          documentId: z.string().max(100),
          documentName: z.string().max(300),
          location: z.object({ kind: z.enum(SOURCE_KINDS), value: z.string().max(20_000) }),
        }),
      )
      .max(100),
    model: z.string().max(200).nullable().default(null),
  })
  .refine(({ rating, reason }) => rating === 'down' || reason === null, {
    path: ['reason'],
    message: 'only a "down" rating has a reason',
  });

/** Ratings of the bot's answers, for the UI in barbot/. */
@ApiTags('feedback (UI)')
@ApiBearerAuth()
@ApiDefaultResponse({ type: ErrorDto, description: 'Any error' })
@Controller('api/feedback')
export class FeedbackController {
  readonly #store: FeedbackStore;

  constructor(@Inject(FEEDBACK_STORE) store: FeedbackStore) {
    this.#store = store;
  }

  @Get()
  @ApiOperation({ summary: 'All feedback, last saved first' })
  @ApiOkResponse({ type: [SavedFeedbackDto] })
  async list() {
    return this.#store.list();
  }

  @Put(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Save the rating of an answer, or replace it. The caller makes the ID.' })
  @ApiBody({ type: FeedbackDto })
  @ApiNoContentResponse()
  async save(
    @Param() params: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const { id } = parse(idSchema, params);
    const feedback = await jsonBody(feedbackSchema, request, response);
    await this.#store.save({ id, ...feedback, savedAt: new Date().toISOString() });
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Take a rating back' })
  @ApiNoContentResponse()
  async delete(@Param('id') id: string): Promise<void> {
    if (await this.#store.delete(id)) return;
    throw new LibraryError('FEEDBACK_NOT_FOUND', `No feedback has the ID "${id}".`);
  }
}
