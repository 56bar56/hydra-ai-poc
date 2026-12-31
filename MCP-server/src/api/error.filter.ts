import { Catch, HttpException, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { describeError, LibraryError, type ErrorCode } from '../library/errors.ts';

const STATUS: Record<ErrorCode, number> = {
  INVALID_INPUT: 400,
  PATH_NOT_ALLOWED: 403,
  NO_ALLOWED_FOLDERS: 403,
  SOURCE_NOT_FOUND: 404,
  FILE_NOT_FOUND: 404,
  PAGE_OUT_OF_RANGE: 400,
  FILE_NOT_READY: 409,
  NAME_EXISTS: 409,
  SAME_CONTENT: 409,
  COLLECTION_NOT_FOUND: 404,
  COLLECTION_EXISTS: 409,
  FEEDBACK_NOT_FOUND: 404,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_TYPE: 415,
  NO_TEXT_FOUND: 422,
  EXTRACTION_FAILED: 422,
  PASSWORD_PROTECTED: 422,
  NOT_FAILED: 409,
  ORIGINAL_MISSING: 410,
  EMBEDDING_UNAVAILABLE: 503,
  LIBRARY_UNAVAILABLE: 503,
  OCR_UNAVAILABLE: 503,
  OCR_FAILED: 422,
  INTERNAL_ERROR: 500,
};

/** Every API error has the form { error: { code, message } }. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  readonly #logger = new Logger('Api');

  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (response.headersSent) return;
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const code = status === 404 ? 'ROUTE_NOT_FOUND' : 'INVALID_INPUT';
      response.status(status).json({ error: { code, message: error.message } });
      return;
    }
    if (!(error instanceof LibraryError))
      this.#logger.error(error instanceof Error ? error.stack : String(error));
    const { code, message } = describeError(error);
    response.status(STATUS[code]).json({ error: { code, message } });
  }
}
