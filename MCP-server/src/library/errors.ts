export type ErrorCode =
  | 'INVALID_INPUT'
  | 'PATH_NOT_ALLOWED'
  | 'NO_ALLOWED_FOLDERS'
  | 'SOURCE_NOT_FOUND'
  | 'FILE_NOT_FOUND'
  | 'PAGE_OUT_OF_RANGE'
  | 'FILE_NOT_READY'
  | 'NAME_EXISTS'
  | 'SAME_CONTENT'
  | 'COLLECTION_NOT_FOUND'
  | 'COLLECTION_EXISTS'
  | 'FEEDBACK_NOT_FOUND'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_TYPE'
  | 'NO_TEXT_FOUND'
  | 'EXTRACTION_FAILED'
  | 'PASSWORD_PROTECTED'
  | 'NOT_FAILED'
  | 'ORIGINAL_MISSING'
  | 'EMBEDDING_UNAVAILABLE'
  | 'LIBRARY_UNAVAILABLE'
  | 'OCR_UNAVAILABLE'
  | 'OCR_FAILED'
  | 'INTERNAL_ERROR';

/** An error whose message is safe and useful to show to the bot or the user. */
export class LibraryError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'LibraryError';
    this.code = code;
  }
}

/** A problem in the setup that the person starting the server must fix. */
export class ConfigError extends Error {}

export function describeError(error: unknown): { code: ErrorCode; message: string } {
  if (error instanceof LibraryError) return { code: error.code, message: error.message };
  return {
    code: 'INTERNAL_ERROR',
    message: 'Something unexpected went wrong. The server log has the details.',
  };
}
