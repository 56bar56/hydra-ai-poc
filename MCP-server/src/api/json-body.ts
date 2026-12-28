import type { Request, Response } from 'express';
import express from 'express';
import type { z } from 'zod';
import { LibraryError } from '../library/errors.ts';
import { parse } from './files.controller.ts';

const readJson = express.json({ limit: '1mb' });

/** Reads and checks a JSON body. Nest's own parser is off, because MCP reads its own requests. */
export async function jsonBody<T extends z.ZodType>(
  schema: T,
  request: Request,
  response: Response,
): Promise<z.output<T>> {
  await new Promise<void>((resolve, reject) => {
    readJson(request, response, (error?: unknown) => {
      if (error) reject(new LibraryError('INVALID_INPUT', 'The body is not valid JSON or is too large.'));
      else resolve();
    });
  });
  return parse(schema, request.body);
}
