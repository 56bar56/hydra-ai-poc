// The formats of the chat API. They are defined in barbot/src/api/types.ts, and
// test/agent.test.ts checks that both stay the same.

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** A piece of a file that an answer can cite. */
export interface Source {
  documentId: string;
  documentName: string;
  location: { kind: 'page' | 'slide' | 'sheet' | 'section'; value: string };
  passage: string;
}

export type ChatEvent =
  | { type: 'delta'; text: string }
  | ({ type: 'citation'; number: number; quote: string } & Source)
  | { type: 'done'; found: boolean; inputTokens: number; outputTokens: number }
  | { type: 'error'; code: 'model_unavailable' | 'internal' };

/** The models to choose from, by their label. */
export interface ModelList {
  current: string;
  /** The first one is built in. */
  local: string[];
  /** These need an API key. */
  online: string[];
  /** Tells the UI that `documentIds` in a question is obeyed. */
  canLimitDocuments: true;
}

export type ModelErrorCode = 'invalid_key' | 'unreachable' | 'model_not_found';
