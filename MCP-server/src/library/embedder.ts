import { LibraryError } from './errors.ts';

export interface Embedder {
  readonly model: string;
  /** Returns one vector per text, in the same order. */
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

const DIMENSIONS = 1024;
// Loading the model takes seconds. Ollama's default is to unload it after 5 minutes.
const KEEP_LOADED = '30m';
const TIMEOUT_MS = 120_000;

/** Embeds text with a model running in Ollama on this computer. */
export class OllamaEmbedder implements Embedder {
  readonly model: string;
  readonly #url: string;

  constructor(url: string, model: string) {
    this.model = model;
    this.#url = url;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let response: Response;
    let body: { embeddings?: unknown; error?: unknown };
    try {
      response = await fetch(new URL('/api/embed', this.#url), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: this.model, input: texts, keep_alive: KEEP_LOADED }),
        redirect: 'error', // file text must not follow a redirect to another computer
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      body = (await response.json()) as typeof body;
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new LibraryError(
        'EMBEDDING_UNAVAILABLE',
        timeout.aborted
          ? 'Ollama took too long to answer. Check that it is not busy with another model, then try again.'
          : `Cannot reach Ollama at ${this.#url}. Start it with "ollama serve", then try again.`,
        { cause: error },
      );
    }
    if (response.status === 404) {
      throw new LibraryError(
        'EMBEDDING_UNAVAILABLE',
        `Ollama does not have the model "${this.model}". Run "ollama pull ${this.model}", then try again.`,
      );
    }
    if (!response.ok) {
      throw new LibraryError(
        'EMBEDDING_UNAVAILABLE',
        `Ollama returned an error (${response.status}). Check the Ollama log, then try again.`,
        { cause: body.error },
      );
    }
    const vectors = body.embeddings;
    if (!isVectorList(vectors, texts.length)) {
      throw new LibraryError(
        'EMBEDDING_UNAVAILABLE',
        `The model "${this.model}" did not return ${DIMENSIONS} numbers per text. Set embeddingModel to "bge-m3".`,
      );
    }
    return vectors;
  }
}

function isVectorList(value: unknown, count: number): value is number[][] {
  return (
    Array.isArray(value) &&
    value.length === count &&
    value.every((vector) => Array.isArray(vector) && vector.length === DIMENSIONS)
  );
}
