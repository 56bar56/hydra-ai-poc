import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'pg';
import { ConfigError, LibraryError } from '../library/errors.ts';
import { updateSchema } from './postgres-schema.ts';

export const CONNECT_TIMEOUT_MS = 10_000;
/** A network that fails silently gives no error, so an answer that takes longer counts as a lost connection. */
const QUERY_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_DELAY_MS = 20_000;
/** The lock's name in PostgreSQL. Every version of this server must use the same number. */
const LOCK_KEY = 4_839_201_776;
/** PostgreSQL needs a moment to notice that a server was killed, so a new one does not give up at once. */
const START_WAIT_MS = 2000;
const START_RETRY_MS = 100;
const REGAIN_RETRY_MS = 1000;
/** Counted from the moment the library was lost, so later changes fail at once. */
const LOST_WAIT_MS = 5000;
const LOST_RETRY_MS = 50;

export interface HoldOptions {
  databaseUrl: string;
  embeddingModel: string;
  updates: readonly string[];
  /** Tells the person running the server that the library was lost or is back. */
  onNotice?: ((message: string) => void) | undefined;
}

/**
 * Makes this process the only server that changes the library. PostgreSQL keeps the lock for as long as
 * the connection lives, so a killed server leaves nothing behind.
 *
 * Every change goes through that same connection. So when it is lost, no change can get through, not even
 * one that was already on its way.
 */
export class LibraryHold {
  readonly #options: HoldOptions;
  readonly #closing = new AbortController();
  /** Null while the library is lost. */
  #client: Client | null = null;
  #lostAt = 0;
  #regaining: Promise<void> = Promise.resolve();
  #lastWrite: Promise<unknown> = Promise.resolve();

  private constructor(options: HoldOptions) {
    this.#options = options;
  }

  static async take(options: HoldOptions): Promise<LibraryHold> {
    const hold = new LibraryHold(options);
    hold.#use(await connect(options, START_WAIT_MS));
    return hold;
  }

  /** Waits a moment for a lost library. */
  async whenHeld(): Promise<void> {
    while (!this.#client) {
      if (this.#closing.signal.aborted || Date.now() > this.#lostAt + LOST_WAIT_MS) throw unavailable();
      await sleep(LOST_RETRY_MS);
    }
  }

  /** Runs one change at a time. Fails at once while the library is lost. */
  async write<T>(action: (client: Client) => Promise<T>): Promise<T> {
    const write = this.#lastWrite.then(() => this.#run(action));
    this.#lastWrite = write.catch(() => undefined);
    return write;
  }

  async release(): Promise<void> {
    this.#closing.abort();
    await this.#lastWrite;
    await this.#regaining;
    await this.#client?.end();
  }

  #use(client: Client): void {
    this.#client = client;
    client.once('end', () => this.#lose(client));
  }

  #lose(client: Client): void {
    if (this.#client !== client || this.#closing.signal.aborted) return;
    this.#client = null;
    this.#lostAt = Date.now();
    this.#options.onNotice?.('Lost the connection to the library. Nothing is changed until it is back.');
    this.#regaining = this.#regain();
  }

  async #regain(): Promise<void> {
    let lastProblem = '';
    while (!this.#closing.signal.aborted) {
      try {
        this.#use(await connect(this.#options));
        this.#options.onNotice?.('This server has the library again.');
        return;
      } catch (error) {
        const problem = messageOf(error);
        if (problem !== lastProblem) this.#options.onNotice?.(`Cannot use the library yet: ${problem}`);
        lastProblem = problem;
      }
      await sleep(REGAIN_RETRY_MS, undefined, { signal: this.#closing.signal }).catch(() => undefined);
    }
  }

  async #run<T>(action: (client: Client) => Promise<T>): Promise<T> {
    const client = this.#client;
    if (!client) throw unavailable();
    try {
      return await action(client);
    } catch (error) {
      if (isConnectionProblem(error)) {
        this.#lose(client);
        void client.end(); // after a timeout it is still open
      }
      return throwClearly(error);
    }
  }
}

/** Passes on an error, but says it clearly when the database could not be reached. */
export function throwClearly(error: unknown): never {
  throw isConnectionProblem(error) ? unavailable(error) : error;
}

export function isConnectionProblem(error: unknown): boolean {
  if (!(error instanceof Error) || error instanceof LibraryError) return false;
  // PostgreSQL's codes for lost connections and for stopping or starting, or a code from the network.
  if ('code' in error && typeof error.code === 'string') return /^(08|57P0|E[A-Z])/.test(error.code);
  return /connection|timeout|not queryable/i.test(error.message); // pg gives these no code
}

function unavailable(cause?: unknown): LibraryError {
  return new LibraryError(
    'LIBRARY_UNAVAILABLE',
    'The server lost its connection to the library, or another server is using it. It tries again by itself. Wait a moment and repeat this. The server log has the details.',
    { cause },
  );
}

/** Returns a connection that has the lock, on a database that this server can use. */
async function connect({ databaseUrl, embeddingModel, updates }: HoldOptions, waitMs = 0): Promise<Client> {
  const client = new Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    keepAlive: true,
    keepAliveInitialDelayMillis: KEEP_ALIVE_DELAY_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  client.on('error', () => undefined); // "end" follows, and a running query reports it too
  try {
    await client.connect().catch((error: unknown) => {
      throw cannotConnect(databaseUrl, error);
    });
    // When the server's computer disappears, PostgreSQL notices within a minute instead of two hours.
    await client.query(
      'SET tcp_keepalives_idle = 20; SET tcp_keepalives_interval = 10; SET tcp_keepalives_count = 3',
    );
    const deadline = Date.now() + waitMs;
    while (!(await tryLock(client))) {
      if (Date.now() >= deadline) throw inUse();
      await sleep(START_RETRY_MS);
    }
    // Only with the lock, so a newer server does not change the tables under a running one.
    await checkModel(client, embeddingModel); // before the update, so refusing changes nothing
    await updateSchema(client, updates);
    return client;
  } catch (error) {
    await client.end();
    throw error;
  }
}

async function tryLock(client: Client): Promise<boolean> {
  const { rows } = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [
    LOCK_KEY,
  ]);
  return rows[0]!.locked;
}

/** Vectors from different models cannot be compared, so search would return the wrong passages. */
async function checkModel(client: Client, wanted: string): Promise<void> {
  const { rows: tables } = await client.query<{ exists: boolean }>(
    `SELECT to_regclass('files') IS NOT NULL AS exists`,
  );
  if (!tables[0]!.exists) return; // a new database
  const { rows } = await client.query<{ model: string }>(
    'SELECT DISTINCT embedding_model AS model FROM files WHERE embedding_model IS NOT NULL ORDER BY model',
  );
  const other = rows.find(({ model }) => !modelNames(wanted).includes(model));
  if (!other) return;
  throw new ConfigError(
    `The library was built with the embedding model "${other.model}", but the config says "${wanted}". Their vectors cannot be compared, so search would not work. Either:
- set "embeddingModel": "${other.model}" in library.config.json, or
- empty the library as the README explains, start the server again and add the documents again.`,
  );
}

/** Every way to write this model's name. Ollama reads a name without a version as "latest". */
export function modelNames(model: string): string[] {
  if (model.endsWith(':latest')) return [model, model.slice(0, -':latest'.length)];
  return model.includes(':') ? [model] : [model, `${model}:latest`];
}

function cannotConnect(databaseUrl: string, error: unknown): ConfigError {
  // Never show the whole address, because it has the password.
  return new ConfigError(
    `Cannot connect to PostgreSQL at ${new URL(databaseUrl).host}: ${messageOf(error)}
- If it is not running, start it with: docker compose up -d --wait postgres
- If it is, check the address, user, password and database name in LIBRARY_DATABASE_URL. The README has an example.`,
    { cause: error },
  );
}

/** Some network errors have only a code. */
function messageOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.message || ('code' in error ? String(error.code) : String(error));
}

function inUse(): ConfigError {
  return new ConfigError(
    'The library is in use by another server. Only one server can use a library at a time. Connect to the running server instead (MCP clients such as Claude Code use its /mcp address), or stop it and start this one again. If its computer crashed, wait a minute first.',
  );
}
